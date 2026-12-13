-- Auth integration: the access-token hook, contact sync from GoTrue, session revocation and the
-- internal helpers that touch GoTrue-owned objects. GoTrue objects (auth.sessions,
-- auth.refresh_tokens, auth.users columns, deletes of auth.users) are reached DYNAMICALLY through
-- execute format(...) behind to_regclass / information_schema guards, so static `db lint` and the
-- database-only stack see no reference. The real-GoTrue path is a required staging gate before the
-- first production apply (M4). JWT claims are never trusted for decisions.

-- ---------------------------------------------------------------------------------------------
-- Hook: blocks pending, suspended, expelled and missing members at sign-in and refresh. No writes.
-- ---------------------------------------------------------------------------------------------
create function public.custom_access_token_hook(event jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := internal.try_uuid(event ->> 'user_id');
  v_status text;
  v_type text;
  v_claims jsonb := coalesce(event -> 'claims', '{}'::jsonb);
begin
  select m.status, m.member_type into v_status, v_type from public.members m where m.user_id = v_uid;
  if v_status is null then
    return pg_catalog.jsonb_build_object('error', pg_catalog.jsonb_build_object('http_code', 403, 'message', 'account_missing'));
  end if;
  if v_status <> 'active' then
    return pg_catalog.jsonb_build_object('error', pg_catalog.jsonb_build_object('http_code', 403, 'message', 'account_' || v_status));
  end if;
  -- UI-only hints; RLS and RPCs never read them.
  v_claims := v_claims || pg_catalog.jsonb_build_object('app_status', v_status, 'app_member_type', v_type);
  return pg_catalog.jsonb_set(event, '{claims}', v_claims);
end $$;

revoke all on function public.custom_access_token_hook(jsonb) from public, anon, authenticated;
grant execute on function public.custom_access_token_hook(jsonb) to supabase_auth_admin;

-- ---------------------------------------------------------------------------------------------
-- Dynamic access to GoTrue-owned objects
-- ---------------------------------------------------------------------------------------------
-- Ends every session and refresh token of a user. A no-op when the objects do not exist.
create function internal.revoke_sessions(p_uid uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if pg_catalog.to_regclass('auth.refresh_tokens') is not null then
    execute format('delete from auth.refresh_tokens where user_id = %L', p_uid::text);
  end if;
  if pg_catalog.to_regclass('auth.sessions') is not null then
    execute format('delete from auth.sessions where user_id = %L', p_uid);
  end if;
end $$;

-- Sets or clears auth.users.banned_until (p_until null clears it).
create function internal.set_banned_until(p_uid uuid, p_until timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'auth' and table_name = 'users' and column_name = 'banned_until') then
    execute format('update auth.users set banned_until = %L where id = %L', p_until, p_uid);
  end if;
end $$;

create function internal.delete_auth_user(p_uid uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if pg_catalog.to_regclass('auth.users') is not null then
    execute format('delete from auth.users where id = %L', p_uid);
  end if;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Contact sync: the only writer of member_private.email / phone, and only with CONFIRMED values.
-- ---------------------------------------------------------------------------------------------
create function internal.sync_member_contact() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_member public.members%rowtype;
  v_stored public.member_private%rowtype;
begin
  select * into v_member from public.members m where m.user_id = new.id;
  if not found then
    return new;
  end if;
  select * into v_stored from public.member_private p where p.user_id = new.id;
  if not found then
    return new;
  end if;

  if new.phone is not null and new.phone_confirmed_at is not null and new.phone is distinct from v_stored.phone then
    update public.member_private set phone = new.phone where user_id = new.id;
    perform internal.audit_append('member.phone_changed', 'member', new.id::text, v_member.chapter_id, new.id,
      'dbCore.audit.phoneChanged', pg_catalog.jsonb_build_object('masked', '***' || pg_catalog.right(new.phone, 2)),
      pg_catalog.jsonb_build_object('fields', pg_catalog.jsonb_build_array('phone')), null, true);
    perform internal.notify_users(array[new.id], 'account', 'dbCore.notifications.phoneChanged');
  end if;

  if new.email is not null and new.email_confirmed_at is not null
     and lower(new.email) is distinct from lower(coalesce(v_stored.email::text, '')) then
    update public.member_private set email = new.email where user_id = new.id;
    perform internal.audit_append('member.email_changed', 'member', new.id::text, v_member.chapter_id, new.id,
      'dbCore.audit.emailChanged', '{}',
      pg_catalog.jsonb_build_object('fields', pg_catalog.jsonb_build_array('email')), null, true);
    perform internal.notify_users(array[new.id], 'account', 'dbCore.notifications.emailChanged');
  end if;
  return new;
end $$;

do $$
begin
  if pg_catalog.to_regclass('auth.users') is not null then
    execute 'create trigger sync_member_contact after update of email, phone, phone_confirmed_at, email_confirmed_at on auth.users '
            'for each row execute function internal.sync_member_contact()';
  end if;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Erasing a pending member (owner-only; no grant). The caller (accounts' verification_decide reject)
-- writes the account.rejected audit row first and deletes its own tables before calling this.
-- ---------------------------------------------------------------------------------------------
create function internal.erase_pending_member(p_uid uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_status text;
begin
  select m.status into v_status from public.members m where m.user_id = p_uid for update;
  if not found then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if v_status <> 'pending' then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'invalid_transition');
  end if;
  delete from public.member_status_events where user_id = p_uid;
  delete from public.member_consents where user_id = p_uid;
  delete from public.parent_child_links where parent_id = p_uid or child_id = p_uid;
  delete from public.member_private where user_id = p_uid;
  delete from public.notifications where user_id = p_uid;
  delete from public.email_outbox where user_id = p_uid;
  delete from public.notification_prefs where user_id = p_uid;
  delete from public.members where user_id = p_uid;
  perform internal.delete_auth_user(p_uid);
end $$;

-- parent_child_links delete is allowed only on this path (pending erase) for the owner role.
create function internal.parent_child_links_delete_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user in ('postgres', 'supabase_admin') then
    return old;
  end if;
  raise exception using errcode = 'PT403', message = 'dbCore.errors.forbidden', hint = 'immutable';
end $$;
create trigger parent_child_links_no_delete before delete on public.parent_child_links
  for each row execute function internal.parent_child_links_delete_guard();

-- Writes a guardian link: the only writer of parent_child_links. The child id is resolved
-- server-side by the caller (bug 1: never trust a client-supplied child).
create function internal.link_parent_child(p_parent uuid, p_child uuid, p_source text, p_actor uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  insert into public.parent_child_links (parent_id, child_id, source, created_by)
  values (p_parent, p_child, p_source, p_actor)
  on conflict (parent_id, child_id) where ended_at is null do nothing
  returning id into v_id;
  if v_id is null then
    select l.id into v_id from public.parent_child_links l
     where l.parent_id = p_parent and l.child_id = p_child and l.ended_at is null;
  end if;
  return v_id;
end $$;

-- Never self; for definer RPCs (set_member_status, verification_decide). No grant: a uid-taking
-- function reachable by authenticated would be an oracle on membership, chapter and age.
create function internal.can_manage_member(p_actor uuid, p_target uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_actor is distinct from p_target
     and exists (select 1 from public.members m
                  where m.user_id = p_target
                    and internal.can_for(p_actor, 'member.access.manage', pg_catalog.jsonb_build_object('chapterId', m.chapter_id), internal.now()))
$$;

create function internal.can_verify_account(p_actor uuid, p_target uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_actor is distinct from p_target
     and exists (select 1 from public.members m
                  where m.user_id = p_target
                    and internal.can_for(p_actor, 'account.verify', pg_catalog.jsonb_build_object('chapterId', m.chapter_id), internal.now()))
$$;

-- True when p_uid is the only active member holding an open grant of system.manage or system-scope
-- role.assign (also used by admin's end_role).
create function internal.would_orphan_system_admin(p_uid uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_holders uuid[];
begin
  select coalesce(array_agg(m.user_id), '{}'::uuid[]) into v_holders
    from public.members m
   where m.status = 'active'
     and exists (select 1 from internal.effective_grants_for(m.user_id, internal.now()) g
                  where g.permission = 'system.manage' or (g.permission = 'role.assign' and g.scope_level = 'system'));
  return p_uid = any (v_holders) and cardinality(v_holders) = 1;
end $$;

revoke all on function internal.revoke_sessions(uuid), internal.set_banned_until(uuid, timestamptz),
  internal.delete_auth_user(uuid), internal.sync_member_contact(), internal.erase_pending_member(uuid),
  internal.parent_child_links_delete_guard(), internal.link_parent_child(uuid, uuid, text, uuid),
  internal.can_manage_member(uuid, uuid), internal.can_verify_account(uuid, uuid),
  internal.would_orphan_system_admin(uuid) from public, anon, authenticated;
