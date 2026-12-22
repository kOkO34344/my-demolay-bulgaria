-- Services (M4b.1): counters, member and invitation lookups, the orphan auth-user listing and the gate
-- probe of the staging test. All are service-only; authority over people stays in the person-level RPCs.

-- ---------------------------------------------------------------------------------------------
-- One hit on a budget in the current hour or day (UTC). Refuses without raising, so the function can
-- answer with its own message. public.rate_limits (hour windows, raising) is separate and untouched.
-- The caller passes a keyed HMAC as p_subject, never a raw address, phone or IP. Each kind is used
-- with one unit only (the hour and day windows of the same subject would share a row at midnight).
-- ---------------------------------------------------------------------------------------------
create function public.service_counter_take(p_kind text, p_subject text, p_max int, p_unit text default 'hour') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_key text;
  v_window timestamptz;
  v_hits int;
  v_allowed boolean := false;
begin
  if p_kind is null or p_kind = '' or p_subject is null or p_subject = '' then
    perform internal.raise_validation('dbCore.errors.invalidInput', '{"field":"p_subject"}');
  end if;
  if p_max is null or p_max < 0 then
    perform internal.raise_validation('dbCore.errors.invalidInput', '{"field":"p_max"}');
  end if;
  if p_unit is null or p_unit not in ('hour', 'day') then
    perform internal.raise_validation('dbCore.errors.invalidInput', '{"field":"p_unit"}');
  end if;

  v_key := pg_catalog.encode(sha256(pg_catalog.convert_to(p_kind || ':' || p_subject, 'utf8')), 'hex');
  v_window := pg_catalog.date_trunc(p_unit, internal.now() at time zone 'UTC') at time zone 'UTC';

  if p_max > 0 then
    insert into public.service_counters as c (key, window_start, hits) values (v_key, v_window, 1)
    on conflict (key, window_start) do update set hits = c.hits + 1 where c.hits < p_max
    returning c.hits into v_hits;
    v_allowed := v_hits is not null;
  end if;
  if not v_allowed then
    select c.hits into v_hits from public.service_counters c where c.key = v_key and c.window_start = v_window;
  end if;
  return pg_catalog.jsonb_build_object(
    'allowed', v_allowed,
    'hits', coalesce(v_hits, 0),
    'max', p_max,
    'resetsAt', internal.iso(v_window + case p_unit when 'day' then interval '24 hours' else interval '1 hour' end));
end $$;

-- ---------------------------------------------------------------------------------------------
-- Invitations. The token is hashed in SQL, so a function never sees a stored hash.
-- ---------------------------------------------------------------------------------------------
-- The address of a usable invitation: signup_start replaces the form e-mail with it, so the codes must
-- be sent (and hashed) for exactly this value.
create function public.service_invitation_email(p_token text) returns text
language sql stable security definer set search_path = '' as $$
  select pg_catalog.lower(i.email::text)
    from public.invitations i
   where i.token_hash = internal.invitation_token_hash(coalesce(p_token, ''))
     and i.status = 'pending' and i.expires_at > internal.now()
$$;

create function public.service_invitation_get(p_id uuid, p_token text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'id', i.id,
    'email', i.email,
    'invitedBy', i.invited_by,
    'chapterId', i.chapter_id,
    'chapterName', internal.loc(c.name_en, c.name_bg),
    'inviterName', i.inviter_name,
    'status', case when i.status = 'pending' and i.expires_at <= internal.now() then 'expired' else i.status end,
    'expiresAt', internal.iso(i.expires_at),
    'tokenOk', coalesce(i.token_hash = internal.invitation_token_hash(p_token), false))
    from public.invitations i
    join public.chapters c on c.id = i.chapter_id
   where i.id = p_id
$$;

-- ---------------------------------------------------------------------------------------------
-- Members and GoTrue users
-- ---------------------------------------------------------------------------------------------
create function public.service_member_exists(p_user_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.members m where m.user_id = p_user_id)
$$;

create function public.service_member_language(p_user_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select internal.member_language(p_user_id)
$$;

-- Users the signup function created that never got a member row. Dynamic SQL, so a database without
-- GoTrue's tables answers with nothing.
create function public.service_orphan_auth_user_ids(p_older_than interval default '1 hour', p_limit int default 100)
returns setof uuid
language plpgsql stable security definer set search_path = '' as $$
begin
  if pg_catalog.to_regclass('auth.users') is null then
    return;
  end if;
  return query execute
    'select u.id from auth.users u
      where u.raw_app_meta_data ->> ''created_by'' = ''signup''
        and u.created_at < $1
        and not exists (select 1 from public.members m where m.user_id = u.id)
      order by u.created_at, u.id
      limit $2'
    using internal.now() - coalesce(p_older_than, interval '1 hour'), greatest(coalesce(p_limit, 100), 0);
end $$;

-- ---------------------------------------------------------------------------------------------
-- Staging gate only. Two guards: the env=test settings row (data, so not enough alone) and the
-- tests schema, which never exists in production.
-- ---------------------------------------------------------------------------------------------
create function public.service_gate_probe(p_user_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_status text;
  v_banned timestamptz;
  v_sessions bigint := 0;
  v_tokens bigint := 0;
begin
  if not exists (select 1 from internal.settings s where s.key = 'env' and s.value = 'test')
     or pg_catalog.to_regclass('tests.sink_messages') is null then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'not_test_environment');
  end if;
  select m.status into v_status from public.members m where m.user_id = p_user_id;
  if pg_catalog.to_regclass('auth.users') is not null then
    execute 'select u.banned_until from auth.users u where u.id = $1' into v_banned using p_user_id;
  end if;
  if pg_catalog.to_regclass('auth.sessions') is not null then
    execute 'select count(*) from auth.sessions s where s.user_id = $1' into v_sessions using p_user_id;
  end if;
  if pg_catalog.to_regclass('auth.refresh_tokens') is not null then
    execute 'select count(*) from auth.refresh_tokens t where t.user_id = $1::text' into v_tokens using p_user_id;
  end if;
  return pg_catalog.jsonb_build_object(
    'memberStatus', v_status,
    'bannedUntil', case when v_banned is null then null else internal.iso(v_banned) end,
    'sessions', v_sessions,
    'refreshTokens', v_tokens);
end $$;

revoke all on function public.service_counter_take(text, text, int, text), public.service_invitation_email(text),
  public.service_invitation_get(uuid, text), public.service_member_exists(uuid), public.service_member_language(uuid),
  public.service_orphan_auth_user_ids(interval, int), public.service_gate_probe(uuid) from public, anon, authenticated;
grant execute on function public.service_counter_take(text, text, int, text), public.service_invitation_email(text),
  public.service_invitation_get(uuid, text), public.service_member_exists(uuid), public.service_member_language(uuid),
  public.service_orphan_auth_user_ids(interval, int), public.service_gate_probe(uuid) to service_role;
