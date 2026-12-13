-- Invitation RPCs (no view: invitations_v is replaced by the definer read RPC invitation_list).
-- Authority: member.access.manage OR account.verify over the invitation's chapter. pre_approved is
-- computed server-side (the inviter holds account.verify over the chapter, the required ID is present
-- and, for a parent, the child resolves to an active non-parent member the inviter also verifies);
-- it is never read from the input. Tokens are 32 random bytes; only their sha256 is stored, so the
-- plaintext token and link are returned once, by invitation_create and invitation_resend.

-- Exact-key builder shared by create, list, revoke and resend. status is derived: a pending row past
-- its expiry is "expired".
create function internal.invitation_json(p_inv public.invitations) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'id', p_inv.id,
    'email', p_inv.email,
    'firstName', p_inv.first_name,
    'lastName', p_inv.last_name,
    'memberType', p_inv.member_type,
    'chapterId', p_inv.chapter_id,
    'demId', p_inv.dem_id,
    'childDemId', p_inv.child_dem_id,
    'invitedBy', internal.person_ref(p_inv.invited_by),
    'preApproved', p_inv.pre_approved,
    'createdAt', internal.iso(p_inv.created_at),
    'expiresAt', internal.iso(p_inv.expires_at),
    'acceptedAt', case when p_inv.accepted_at is null then null else internal.iso(p_inv.accepted_at) end,
    'acceptedUserId', p_inv.accepted_user_id,
    'revokedAt', case when p_inv.revoked_at is null then null else internal.iso(p_inv.revoked_at) end,
    'status', case when p_inv.status = 'pending' and p_inv.expires_at <= internal.now() then 'expired' else p_inv.status end)
$$;

create function internal.try_int(p_text text) returns int
language plpgsql immutable set search_path = '' as $$
begin
  return p_text::int;
exception when others then
  return null;
end $$;

create function internal.new_invitation_token() returns text
language sql volatile set search_path = '' as $$
  select pg_catalog.encode(extensions.gen_random_bytes(32), 'hex')
$$;

-- May the caller manage invitations of this chapter?
create function internal.can_invite_in(p_chapter uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.can_obj('member.access.manage', p_chapter) or app.can_obj('account.verify', p_chapter)
$$;

-- ---------------------------------------------------------------------------------------------
create function public.invitation_create(p jsonb, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_email text;
  v_first text;
  v_last text;
  v_type text;
  v_chapter uuid;
  v_dem text;
  v_child text;
  v_pre boolean;
  v_child_member public.members%rowtype;
  v_inviter public.members%rowtype;
  v_token text;
  v_inv public.invitations%rowtype;
  v_lapsed record;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  if not (app.can_anywhere('member.access.manage') or app.can_anywhere('account.verify')) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if p is null or pg_catalog.jsonb_typeof(p) <> 'object' then
    perform internal.accounts_invalid('dbCore.errors.invalidInput', 'p');
  end if;

  -- replay: same actor, same action, same request id -> nothing is written (the plaintext token is gone)
  if internal.audit_replay(v_uid, p_request_id, 'invitation.created') then
    select * into v_inv from public.invitations i where i.invited_by = v_uid and i.create_request_id = p_request_id;
    if found then
      return internal.invitation_json(v_inv) || pg_catalog.jsonb_build_object('token', null, 'link', null);
    end if;
  end if;

  v_email := pg_catalog.lower(pg_catalog.btrim(coalesce(p ->> 'email', '')));
  v_first := pg_catalog.btrim(coalesce(p ->> 'firstName', ''));
  v_last := pg_catalog.btrim(coalesce(p ->> 'lastName', ''));
  v_type := p ->> 'memberType';
  v_chapter := internal.try_uuid(p ->> 'chapterId');
  v_dem := nullif(pg_catalog.upper(pg_catalog.btrim(coalesce(p ->> 'demId', ''))), '');
  v_child := nullif(pg_catalog.upper(pg_catalog.btrim(coalesce(p ->> 'childDemId', ''))), '');

  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$' or pg_catalog.char_length(v_email) > 254 then
    perform internal.accounts_invalid('validation.invalidEmail', 'email');
  end if;
  if v_first = '' or pg_catalog.char_length(v_first) > 60 then
    perform internal.accounts_invalid(case when v_first = '' then 'validation.required' else 'validation.tooLong' end, 'firstName');
  end if;
  if v_last = '' or pg_catalog.char_length(v_last) > 60 then
    perform internal.accounts_invalid(case when v_last = '' then 'validation.required' else 'validation.tooLong' end, 'lastName');
  end if;
  if v_type is null or v_type not in ('active', 'senior', 'advisor', 'parent') then
    perform internal.accounts_invalid('validation.selectOption', 'memberType');
  end if;
  if v_chapter is null or not exists (select 1 from public.chapters c where c.id = v_chapter and c.status = 'active') then
    perform internal.accounts_invalid('validation.selectOption', 'chapterId');
  end if;
  if v_type = 'parent' then
    v_dem := null;
  else
    v_child := null;
  end if;
  if (v_dem is not null and not internal.valid_dem_id(v_dem)) then
    perform internal.accounts_invalid('signup.errors.demIdFormat', 'demId');
  end if;
  if (v_child is not null and not internal.valid_dem_id(v_child)) then
    perform internal.accounts_invalid('signup.errors.demIdFormat', 'childDemId');
  end if;

  -- authority over THIS chapter; a chapter the caller cannot manage is masked
  if not internal.can_invite_in(v_chapter) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;

  -- a lapsed pending invitation for the same e-mail or DeM ID is revoked by the system first
  for v_lapsed in
    select i.id, i.chapter_id, i.member_type from public.invitations i
     where i.status = 'pending' and i.expires_at <= internal.now()
       and (i.email = v_email::extensions.citext or (v_dem is not null and upper(i.dem_id) = v_dem))
     for update
  loop
    update public.invitations set status = 'revoked', revoked_at = internal.now() where id = v_lapsed.id;
    perform internal.audit_append('invitation.revoked', 'invitation', v_lapsed.id::text, v_lapsed.chapter_id, null,
      'accounts.audit.invitationRevoked', pg_catalog.jsonb_build_object('memberType', v_lapsed.member_type),
      pg_catalog.jsonb_build_object('memberType', v_lapsed.member_type, 'reason', 'expired'), null, true);
  end loop;

  if exists (select 1 from public.member_private mp where mp.email = v_email::extensions.citext) then
    perform internal.raise_conflict('invitations.errors.alreadyMember');
  end if;
  if exists (select 1 from public.invitations i where i.status = 'pending'
              and (i.email = v_email::extensions.citext or (v_dem is not null and upper(i.dem_id) = v_dem))) then
    perform internal.raise_conflict('invitations.errors.alreadyInvited');
  end if;
  if v_dem is not null and exists (select 1 from public.members m where upper(m.dem_id) = v_dem) then
    perform internal.raise_conflict('accounts.errors.demIdTaken');
  end if;

  -- pre-approval: decided here, never taken from the input
  v_pre := app.can_obj('account.verify', v_chapter)
    and ((v_type = 'parent' and v_child is not null) or (v_type <> 'parent' and v_dem is not null));
  if v_pre and v_type = 'parent' then
    select c.* into v_child_member from public.members c
     where upper(c.dem_id) = v_child and c.member_type <> 'parent' and c.status = 'active';
    v_pre := found and app.can_obj('account.verify', v_child_member.chapter_id);
  end if;

  select * into v_inviter from public.members m where m.user_id = v_uid;
  v_token := internal.new_invitation_token();
  insert into public.invitations (token_hash, email, first_name, last_name, member_type, chapter_id, dem_id, child_dem_id,
                                  invited_by, inviter_name, pre_approved, create_request_id, expires_at)
  values (internal.invitation_token_hash(v_token), v_email, v_first, v_last, v_type, v_chapter, v_dem, v_child,
          v_uid, internal.loc(v_inviter.display_name_en, v_inviter.display_name_bg), v_pre, p_request_id,
          internal.now() + interval '14 days')
  returning * into v_inv;
  perform internal.audit_append('invitation.created', 'invitation', v_inv.id::text, v_chapter, null,
    'accounts.audit.invitationCreated', pg_catalog.jsonb_build_object('memberType', v_type),
    pg_catalog.jsonb_build_object('memberType', v_type, 'preApproved', v_pre), null, false, p_request_id);
  return internal.invitation_json(v_inv) || pg_catalog.jsonb_build_object('token', v_token, 'link', '/invite/' || v_token);
end $$;

-- ---------------------------------------------------------------------------------------------
-- invitation_list(p_query {status, chapterId, limit, offset}) -> {items, total}. The visible set
-- equals the invitations RLS set.
-- ---------------------------------------------------------------------------------------------
create function public.invitation_list(p_query jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_chapters uuid[];
  v_status text := p_query ->> 'status';
  v_chapter uuid := internal.try_uuid(p_query ->> 'chapterId');
  v_limit int := least(greatest(coalesce(internal.try_int(p_query ->> 'limit'), 50), 1), 100);
  v_offset int := greatest(coalesce(internal.try_int(p_query ->> 'offset'), 0), 0);
  v_total int;
  v_items jsonb;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  if not (app.can_anywhere('member.access.manage') or app.can_anywhere('account.verify')) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if v_status is not null and v_status not in ('pending', 'accepted', 'revoked', 'expired') then
    perform internal.accounts_invalid('dbCore.errors.invalidInput', 'status');
  end if;
  v_chapters := app.chapters_for('member.access.manage') || app.chapters_for('account.verify');

  select count(*)::int into v_total from public.invitations i
   where i.chapter_id = any (v_chapters)
     and (v_chapter is null or i.chapter_id = v_chapter)
     and (v_status is null
          or (v_status = 'expired' and i.status = 'pending' and i.expires_at <= internal.now())
          or (v_status = 'pending' and i.status = 'pending' and i.expires_at > internal.now())
          or (v_status in ('accepted', 'revoked') and i.status = v_status));
  select coalesce(pg_catalog.jsonb_agg(x.j order by x.created_at desc, x.id), '[]'::jsonb) into v_items
    from (select internal.invitation_json(i) as j, i.created_at, i.id from public.invitations i
           where i.chapter_id = any (v_chapters)
             and (v_chapter is null or i.chapter_id = v_chapter)
             and (v_status is null
                  or (v_status = 'expired' and i.status = 'pending' and i.expires_at <= internal.now())
                  or (v_status = 'pending' and i.status = 'pending' and i.expires_at > internal.now())
                  or (v_status in ('accepted', 'revoked') and i.status = v_status))
           order by i.created_at desc, i.id limit v_limit offset v_offset) x;
  return pg_catalog.jsonb_build_object('items', v_items, 'total', v_total);
end $$;

-- ---------------------------------------------------------------------------------------------
create function public.invitation_revoke(p_id uuid, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_replay boolean;
  v_inv public.invitations%rowtype;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  if not (app.can_anywhere('member.access.manage') or app.can_anywhere('account.verify')) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'invitation.revoked');
  select * into v_inv from public.invitations i where i.id = p_id for update;
  if not found or not internal.can_invite_in(v_inv.chapter_id) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if v_replay then
    return internal.invitation_json(v_inv);
  end if;
  if v_inv.status <> 'pending' or v_inv.expires_at <= internal.now() then
    perform internal.raise_conflict('invitations.errors.notPending');
  end if;
  update public.invitations set status = 'revoked', revoked_at = internal.now() where id = p_id returning * into v_inv;
  perform internal.audit_append('invitation.revoked', 'invitation', p_id::text, v_inv.chapter_id, null,
    'accounts.audit.invitationRevoked', pg_catalog.jsonb_build_object('memberType', v_inv.member_type),
    pg_catalog.jsonb_build_object('memberType', v_inv.member_type, 'reason', 'revoked'), null, false, p_request_id);
  return internal.invitation_json(v_inv);
end $$;

-- ---------------------------------------------------------------------------------------------
-- invitation_resend: replaces "copy the link": rotates the token hash and extends the expiry by 14 days.
-- ---------------------------------------------------------------------------------------------
create function public.invitation_resend(p_id uuid, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_replay boolean;
  v_inv public.invitations%rowtype;
  v_token text;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  if not (app.can_anywhere('member.access.manage') or app.can_anywhere('account.verify')) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'invitation.resent');
  select * into v_inv from public.invitations i where i.id = p_id for update;
  if not found or not internal.can_invite_in(v_inv.chapter_id) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if v_replay then
    return internal.invitation_json(v_inv) || pg_catalog.jsonb_build_object('token', null, 'link', null);
  end if;
  if v_inv.status <> 'pending' then
    perform internal.raise_conflict('invitations.errors.notPending');
  end if;
  v_token := internal.new_invitation_token();
  update public.invitations
     set token_hash = internal.invitation_token_hash(v_token), expires_at = internal.now() + interval '14 days'
   where id = p_id returning * into v_inv;
  perform internal.audit_append('invitation.resent', 'invitation', p_id::text, v_inv.chapter_id, null,
    'accounts.audit.invitationResent', pg_catalog.jsonb_build_object('memberType', v_inv.member_type),
    pg_catalog.jsonb_build_object('memberType', v_inv.member_type), null, false, p_request_id);
  return internal.invitation_json(v_inv) || pg_catalog.jsonb_build_object('token', v_token, 'link', '/invite/' || v_token);
end $$;

revoke all on function internal.invitation_json(public.invitations), internal.new_invitation_token(), internal.try_int(text),
  internal.can_invite_in(uuid) from public, anon, authenticated;
revoke all on function public.invitation_create(jsonb, uuid), public.invitation_list(jsonb),
  public.invitation_revoke(uuid, uuid), public.invitation_resend(uuid, uuid) from public, anon;
grant execute on function public.invitation_create(jsonb, uuid), public.invitation_list(jsonb),
  public.invitation_revoke(uuid, uuid), public.invitation_resend(uuid, uuid) to authenticated;
