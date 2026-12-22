-- Message language (M4a.2, owner decision of 2026-12-21): emails and SMS codes go out in each member's own
-- language. members.language and signup_drafts.language (bg or en, default bg); get_me returns it;
-- update_own_profile accepts it; signup_start stores it in the draft and signup_finalize copies it to the
-- new member. The four replaced functions differ from their last definitions (20260101000120_identity_rpcs.sql
-- and 20260101500040_accounts_signup_rpcs.sql) only in the language lines. A language change goes through the
-- same member.profile_updated audit row as a bio change, because public.members is a guarded table.

alter table public.members add column language text not null default 'bg' check (language in ('bg', 'en'));
alter table public.signup_drafts add column language text not null default 'bg' check (language in ('bg', 'en'));
comment on column public.members.language is 'Message language of the member (bg or en): emails and SMS codes are sent in it. Not PII.';
comment on column public.signup_drafts.language is 'Message language chosen at signup (bg or en); copied to members.language at finalize. Not PII.';

create or replace function public.get_me() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not exists (select 1 from public.members where user_id = v_uid) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  return internal.member_json(v_uid, true, true, true)
    || pg_catalog.jsonb_build_object('language', (select m.language from public.members m where m.user_id = v_uid));
end $$;

create or replace function public.update_own_profile(p_changes jsonb, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_key text;
  v_replay boolean;
  v_fields text[] := '{}';
  m public.members%rowtype;
  v_privacy jsonb;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'member.profile_updated');
  if p_changes is null or pg_catalog.jsonb_typeof(p_changes) <> 'object' or p_changes = '{}'::jsonb then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('changes', 'object'));
  end if;
  for v_key in select k from pg_catalog.jsonb_object_keys(p_changes) k loop
    if v_key not in ('bio', 'avatarUrl', 'privacy', 'language') then
      perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object(v_key, 'notEditable'));
    end if;
  end loop;
  if p_changes ? 'bio' and pg_catalog.jsonb_typeof(p_changes -> 'bio') not in ('null', 'string') then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('bio', 'string'));
  end if;
  if p_changes ? 'bio' and char_length(coalesce(p_changes ->> 'bio', '')) > app.limit('LIMIT_NOTE') then
    perform internal.raise_validation('validation.tooLong', pg_catalog.jsonb_build_object('bio', pg_catalog.jsonb_build_object('count', app.limit('LIMIT_NOTE'))));
  end if;
  if p_changes ? 'avatarUrl' and pg_catalog.jsonb_typeof(p_changes -> 'avatarUrl') = 'string'
     and (p_changes ->> 'avatarUrl') not like v_uid::text || '/avatar/%' then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('avatarUrl', 'ownFolder'));
  end if;
  if p_changes ? 'avatarUrl' and pg_catalog.jsonb_typeof(p_changes -> 'avatarUrl') not in ('null', 'string') then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('avatarUrl', 'string'));
  end if;
  if p_changes ? 'language' and (pg_catalog.jsonb_typeof(p_changes -> 'language') <> 'string'
                                 or (p_changes ->> 'language') not in ('bg', 'en')) then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('language', 'invalid'));
  end if;
  v_privacy := p_changes -> 'privacy';
  if p_changes ? 'privacy' then
    if pg_catalog.jsonb_typeof(v_privacy) <> 'object'
       or exists (select 1 from pg_catalog.jsonb_each(v_privacy) e
                   where e.key not in ('showInDirectory', 'allowMessages') or pg_catalog.jsonb_typeof(e.value) <> 'boolean') then
      perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('privacy', 'object'));
    end if;
  end if;
  if not v_replay then
    select * into m from public.members where user_id = v_uid for update;
    if p_changes ? 'bio' then
      update public.members set bio = nullif(btrim(p_changes ->> 'bio'), '') where user_id = v_uid;
      v_fields := pg_catalog.array_append(v_fields, 'bio'::text);
    end if;
    if p_changes ? 'avatarUrl' then
      update public.members set avatar_path = p_changes ->> 'avatarUrl' where user_id = v_uid;
      v_fields := pg_catalog.array_append(v_fields, 'avatarUrl'::text);
    end if;
    if p_changes ? 'language' then
      update public.members set language = p_changes ->> 'language' where user_id = v_uid;
      v_fields := pg_catalog.array_append(v_fields, 'language'::text);
    end if;
    if v_privacy ? 'showInDirectory' then
      update public.members set show_in_directory = (v_privacy ->> 'showInDirectory')::boolean where user_id = v_uid;
      v_fields := pg_catalog.array_append(v_fields, 'privacy.showInDirectory'::text);
    end if;
    if v_privacy ? 'allowMessages' then
      update public.members set allow_messages = (v_privacy ->> 'allowMessages')::boolean where user_id = v_uid;
      v_fields := pg_catalog.array_append(v_fields, 'privacy.allowMessages'::text);
    end if;
    perform internal.audit_append('member.profile_updated', 'member', v_uid::text, m.chapter_id, v_uid,
      'messages.audit.profileUpdated', '{}', pg_catalog.jsonb_build_object('fields', pg_catalog.to_jsonb(v_fields)),
      null, false, p_request_id);
  end if;
  return internal.member_json(v_uid, true, true, true)
    || pg_catalog.jsonb_build_object('language', (select m2.language from public.members m2 where m2.user_id = v_uid));
end $$;

create or replace function public.signup_start(p jsonb, p_ip text, p_email_code_hash bytea, p_phone_code_hash bytea) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_inv public.invitations%rowtype;
  v_token text := pg_catalog.btrim(coalesce(p ->> 'invitationToken', ''));
  v_type text;
  v_first text;
  v_last text;
  v_birth date;
  v_chapter uuid;
  v_dem text;
  v_child text;
  v_email text;
  v_phone text;
  v_password text;
  v_lang text := case when p ->> 'language' in ('bg', 'en') then p ->> 'language' else 'bg' end;
  v_problem jsonb;
  v_kind text;
  v_current text;
  v_versions jsonb := '{}'::jsonb;
  v_id uuid;
  v_expires timestamptz := internal.now() + interval '30 minutes';
begin
  if p is null or pg_catalog.jsonb_typeof(p) <> 'object' or p_email_code_hash is null or p_phone_code_hash is null then
    perform internal.raise_validation('dbCore.errors.invalidInput', '{"field":"p"}');
  end if;

  v_type := p ->> 'memberType';
  v_first := pg_catalog.btrim(coalesce(p ->> 'firstName', ''));
  v_last := pg_catalog.btrim(coalesce(p ->> 'lastName', ''));
  v_birth := internal.try_date(p ->> 'birthDate');
  v_chapter := internal.try_uuid(p ->> 'chapterId');
  v_dem := nullif(pg_catalog.upper(pg_catalog.btrim(coalesce(p ->> 'demId', ''))), '');
  v_child := nullif(pg_catalog.upper(pg_catalog.btrim(coalesce(p ->> 'childDemId', ''))), '');
  v_email := pg_catalog.lower(pg_catalog.btrim(coalesce(p ->> 'email', '')));
  v_phone := pg_catalog.btrim(coalesce(p ->> 'phone', ''));
  v_password := coalesce(p ->> 'password', '');

  -- Invitation: the row, not the form, decides e-mail, member type and chapter (bug 1); a
  -- pre-approved row also decides the DeM IDs. An unknown, used, revoked or lapsed token is invalidLink.
  if v_token <> '' then
    select * into v_inv from public.invitations i
     where i.token_hash = internal.invitation_token_hash(v_token) and i.status = 'pending' and i.expires_at > internal.now();
    if not found then
      perform internal.accounts_invalid('invitations.errors.invalidLink', 'invitationToken');
    end if;
    v_type := v_inv.member_type;
    v_email := pg_catalog.lower(v_inv.email::text);
    v_chapter := v_inv.chapter_id;
    if v_inv.pre_approved then
      v_dem := pg_catalog.upper(v_inv.dem_id);
      v_child := pg_catalog.upper(v_inv.child_dem_id);
    end if;
  end if;

  if v_type is null or v_type not in ('active', 'senior', 'advisor', 'parent') then
    perform internal.accounts_invalid('validation.selectOption', 'memberType');
  end if;
  if v_first = '' or v_last = '' then
    perform internal.accounts_invalid('validation.required', case when v_first = '' then 'firstName' else 'lastName' end);
  end if;
  if pg_catalog.char_length(v_first) > 60 or pg_catalog.char_length(v_last) > 60 then
    perform internal.accounts_invalid('validation.tooLong', case when pg_catalog.char_length(v_first) > 60 then 'firstName' else 'lastName' end);
  end if;
  if v_birth is null then
    perform internal.accounts_invalid('validation.invalidDate', 'birthDate');
  end if;
  v_problem := internal.accounts_age_problem(v_type, v_birth);
  if v_problem is not null and (v_problem ->> 'blocking')::boolean then
    perform internal.accounts_invalid(v_problem ->> 'key', 'birthDate');
  end if;
  if v_chapter is null or not exists (select 1 from public.chapters c where c.id = v_chapter and c.status = 'active' and not c.is_fictional) then
    perform internal.accounts_invalid('validation.selectOption', 'chapterId');
  end if;
  if v_type = 'parent' then
    if v_child is null then
      perform internal.accounts_invalid('signup.errors.childDemIdRequired', 'childDemId');
    elsif not internal.valid_dem_id(v_child) then
      perform internal.accounts_invalid('signup.errors.demIdFormat', 'childDemId');
    end if;
    v_dem := null;
  else
    if v_dem is null then
      perform internal.accounts_invalid('signup.errors.demIdRequired', 'demId');
    elsif not internal.valid_dem_id(v_dem) then
      perform internal.accounts_invalid('signup.errors.demIdFormat', 'demId');
    end if;
    v_child := null;
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$' or pg_catalog.char_length(v_email) > 254 then
    perform internal.accounts_invalid('validation.invalidEmail', 'email');
  end if;
  if v_phone !~ '^\+[1-9][0-9]{7,14}$' then
    perform internal.accounts_invalid('messages.validation.phoneFormat', 'phone');
  end if;
  if pg_catalog.char_length(v_password) < 10 or pg_catalog.char_length(v_password) > 128
     or v_password !~ '[a-z]' or v_password !~ '[A-Z]' or v_password !~ '[0-9]' or v_password !~ '[^A-Za-z0-9]' then
    perform internal.accounts_invalid('validation.passwordTooWeak', 'password');
  end if;

  -- Consents: privacy and terms are required; the version signed must be the current one.
  foreach v_kind in array array['privacy', 'terms', 'photo'] loop
    select d.version into v_current from public.consent_documents d where d.kind = v_kind and d.is_current;
    if coalesce(p #>> array['consents', v_kind], 'false') = 'true' then
      if v_current is distinct from (p #>> array['consentVersions', v_kind]) then
        perform internal.accounts_invalid('signup.errors.consentRequired', 'consents.' || v_kind);
      end if;
      v_versions := v_versions || pg_catalog.jsonb_build_object(v_kind, v_current);
    elsif v_kind in ('privacy', 'terms') then
      perform internal.accounts_invalid('signup.errors.consentRequired', 'consents.' || v_kind);
    end if;
  end loop;

  -- Rate limit: 6 starts per hour per e-mail, phone and address (literal private to this function).
  perform internal.rate_limit_hit('email', v_email, 6);
  perform internal.rate_limit_hit('phone', v_phone, 6);
  if p_ip is not null and pg_catalog.btrim(p_ip) <> '' then
    perform internal.rate_limit_hit('ip', p_ip, 6);
  end if;

  insert into public.signup_drafts (member_type, first_name, last_name, birth_date, chapter_id, dem_id, child_dem_id, email, phone,
                                    password_hash, invitation_id, consents, email_code_hash, phone_code_hash, expires_at, last_sent_at, language)
  values (v_type, v_first, v_last, v_birth, v_chapter, v_dem, v_child, v_email, v_phone,
          extensions.crypt(v_password, extensions.gen_salt('bf', 8)), v_inv.id, v_versions,
          p_email_code_hash, p_phone_code_hash, v_expires, internal.now(), v_lang)
  returning id into v_id;
  return pg_catalog.jsonb_build_object('signupId', v_id, 'expiresAt', internal.iso(v_expires));
end $$;

create or replace function public.signup_finalize(p_signup_id uuid, p_auth_user_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  d public.signup_drafts%rowtype;
  v_inv public.invitations%rowtype;
  v_dem text;
  v_child text;
  v_name_en text;
  v_chapter_name text;
  v_pre boolean := false;
begin
  select * into d from public.signup_drafts where id = p_signup_id for update;
  if not found then
    raise exception using errcode = 'PT404', message = 'signup.errors.expired';
  end if;
  if d.verified_at is null then
    perform internal.accounts_invalid('dbCore.errors.invalidInput', 'signupId');
  end if;

  -- Existing account (same user, e-mail or phone): identical response, nothing written (enumeration).
  if p_auth_user_id is null
     or exists (select 1 from public.members m where m.user_id = p_auth_user_id)
     or exists (select 1 from public.member_private mp where mp.email = d.email or mp.phone = d.phone) then
    delete from public.signup_drafts where id = p_signup_id;
    return pg_catalog.jsonb_build_object('status', 'pending_verification');
  end if;

  v_dem := d.dem_id;
  v_child := d.child_dem_id;
  if d.invitation_id is not null then
    select * into v_inv from public.invitations i where i.id = d.invitation_id for update;
    if not found or v_inv.status <> 'pending' or v_inv.expires_at <= internal.now() then
      perform internal.accounts_invalid('invitations.errors.invalidLink', 'invitationToken');
    end if;
    if v_inv.pre_approved then
      -- Bug 1: a typed ID never overrides the invitation row.
      v_dem := pg_catalog.upper(v_inv.dem_id);
      v_child := pg_catalog.upper(v_inv.child_dem_id);
      -- The inviter must still be allowed to approve (re-checked: roles can end after the invite).
      v_pre := internal.can_for(v_inv.invited_by, 'account.verify', pg_catalog.jsonb_build_object('chapterId', v_inv.chapter_id), internal.now());
    end if;
  end if;

  v_name_en := d.first_name || ' ' || d.last_name;
  insert into public.members (user_id, username, first_name_en, first_name_bg, last_name_en, last_name_bg,
                              display_name_en, display_name_bg, member_type, status, dem_id, chapter_id, is_fictional, language)
  values (p_auth_user_id, internal.new_username(d.first_name, d.last_name), d.first_name, d.first_name, d.last_name, d.last_name,
          v_name_en, v_name_en, d.member_type, 'pending', null, d.chapter_id, false, d.language);
  insert into public.member_private (user_id, email, phone, birth_date) values (p_auth_user_id, d.email, d.phone, d.birth_date);
  insert into public.member_consents (user_id, kind, version, granted, accepted_at)
  select p_auth_user_id, c.key, c.value #>> '{}', true, d.verified_at from pg_catalog.jsonb_each(d.consents) c
   where pg_catalog.jsonb_typeof(c.value) = 'string';
  insert into public.signup_requests (user_id, chapter_id, submitted_at, email_verified_at, phone_verified_at,
                                      claimed_dem_id, child_dem_id, invitation_id, invited_by)
  values (p_auth_user_id, d.chapter_id, internal.now(), d.verified_at, d.verified_at, v_dem, v_child, v_inv.id, v_inv.invited_by);

  perform internal.audit_append('account.signup_submitted', 'member', p_auth_user_id::text, d.chapter_id, p_auth_user_id,
    'accounts.audit.signupSubmitted', pg_catalog.jsonb_build_object('memberType', d.member_type),
    pg_catalog.jsonb_build_object('memberType', d.member_type, 'chapterId', d.chapter_id, 'viaInvitation', d.invitation_id is not null),
    null, true);
  if d.invitation_id is not null then
    update public.invitations
       set status = 'accepted', accepted_at = internal.now(), accepted_user_id = p_auth_user_id
     where id = v_inv.id;
    perform internal.audit_append('invitation.accepted', 'invitation', v_inv.id::text, v_inv.chapter_id, p_auth_user_id,
      'accounts.audit.invitationAccepted', pg_catalog.jsonb_build_object('memberType', v_inv.member_type),
      pg_catalog.jsonb_build_object('memberType', v_inv.member_type, 'preApproved', v_pre), null, true);
  end if;

  delete from public.signup_drafts where id = p_signup_id;

  if v_pre then
    perform internal.activate_pending(p_auth_user_id, v_inv.invited_by, 'invitation');
    return pg_catalog.jsonb_build_object('status', 'active');
  end if;
  select c.name_en into v_chapter_name from public.chapters c where c.id = d.chapter_id;
  perform internal.notify_users(internal.audience_with_permission('account.verify', d.chapter_id), 'approvals',
    'messages.notifications.signupSubmitted', pg_catalog.jsonb_build_object('name', v_name_en, 'chapter', v_chapter_name),
    pg_catalog.jsonb_build_object('to', '/verification', 'entityType', 'member', 'entityId', p_auth_user_id));
  return pg_catalog.jsonb_build_object('status', 'pending_verification');
end $$;

revoke all on function public.get_me(), public.update_own_profile(jsonb, uuid) from public, anon;
grant execute on function public.get_me(), public.update_own_profile(jsonb, uuid) to authenticated;
revoke all on function public.signup_start(jsonb, text, bytea, bytea), public.signup_finalize(uuid, uuid)
  from public, anon, authenticated;
