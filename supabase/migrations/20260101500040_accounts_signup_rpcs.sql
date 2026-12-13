-- Signup RPCs. The service-only functions are called by the M4 edge functions: the edge function
-- generates the e-mail and SMS codes, HMACs them with a pepper that exists only as an edge secret and
-- passes the HASHES; SQL stores and compares hashes and never returns a code, an e-mail or a phone.
-- signup_options (anon) lists the chapters and the current consent versions.
--
-- Deviation from "raises on a wrong code" (recorded in DECISIONS.md): signup_verify RETURNS
-- {verified:false, error, field, attemptsLeft} on a wrong code instead of raising, because a raised
-- exception rolls the transaction back and would undo the failed-attempt counter and the deletion of
-- the draft on the fifth failure.

create function internal.accounts_invalid(p_key text, p_field text) returns void
language plpgsql set search_path = '' as $$
begin
  perform internal.raise_validation(p_key, pg_catalog.jsonb_build_object('field', p_field));
end $$;

-- sha256 of an invitation token (hex text, 32 random bytes); the plaintext is never stored.
create function internal.invitation_token_hash(p_token text) returns bytea
language sql immutable set search_path = '' as $$
  select sha256(pg_catalog.convert_to(pg_catalog.btrim(p_token), 'utf8'))
$$;

-- ---------------------------------------------------------------------------------------------
create function public.signup_options() returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'chapters', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', c.id, 'name', internal.loc(c.name_en, c.name_bg)) order by c.name_en, c.id)
                            from public.chapters c where c.status = 'active' and not c.is_fictional), '[]'::jsonb),
    'consentVersions', pg_catalog.jsonb_build_object(
      'privacy', (select d.version from public.consent_documents d where d.kind = 'privacy' and d.is_current),
      'terms', (select d.version from public.consent_documents d where d.kind = 'terms' and d.is_current),
      'photo', (select d.version from public.consent_documents d where d.kind = 'photo' and d.is_current)))
$$;

-- ---------------------------------------------------------------------------------------------
-- signup_start(p, p_ip, email code hash, phone code hash) -> {signupId, expiresAt}
-- p keys (signupSchema): memberType, firstName, lastName, birthDate, chapterId, demId, childDemId,
-- email, phone, password, consents{privacy,terms,photo}, consentVersions{privacy,terms,photo},
-- invitationToken.
-- ---------------------------------------------------------------------------------------------
create function public.signup_start(p jsonb, p_ip text, p_email_code_hash bytea, p_phone_code_hash bytea) returns jsonb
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
                                    password_hash, invitation_id, consents, email_code_hash, phone_code_hash, expires_at, last_sent_at)
  values (v_type, v_first, v_last, v_birth, v_chapter, v_dem, v_child, v_email, v_phone,
          extensions.crypt(v_password, extensions.gen_salt('bf', 8)), v_inv.id, v_versions,
          p_email_code_hash, p_phone_code_hash, v_expires, internal.now())
  returning id into v_id;
  return pg_catalog.jsonb_build_object('signupId', v_id, 'expiresAt', internal.iso(v_expires));
end $$;

-- ---------------------------------------------------------------------------------------------
create function public.signup_resend(p_signup_id uuid, p_email_code_hash bytea, p_phone_code_hash bytea) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  d public.signup_drafts%rowtype;
  v_expires timestamptz := internal.now() + interval '30 minutes';
begin
  select * into d from public.signup_drafts where id = p_signup_id for update;
  if not found or d.expires_at <= internal.now() or d.verified_at is not null then
    raise exception using errcode = 'PT404', message = 'signup.errors.expired';
  end if;
  if p_email_code_hash is null or p_phone_code_hash is null then
    perform internal.raise_validation('dbCore.errors.invalidInput', '{"field":"codes"}');
  end if;
  if d.last_sent_at + interval '60 seconds' > internal.now() then
    raise exception using errcode = 'PT409', message = 'accounts.errors.rateLimited', hint = 'cooldown';
  end if;
  if d.resend_count >= 3 then
    raise exception using errcode = 'PT409', message = 'accounts.errors.rateLimited', hint = 'max_resends';
  end if;
  update public.signup_drafts
     set email_code_hash = p_email_code_hash, phone_code_hash = p_phone_code_hash, failed_attempts = 0,
         resend_count = d.resend_count + 1, last_sent_at = internal.now(), expires_at = v_expires
   where id = p_signup_id;
  return pg_catalog.jsonb_build_object('expiresAt', internal.iso(v_expires));
end $$;

-- ---------------------------------------------------------------------------------------------
-- signup_verify: constant-time comparison of the HMAC hashes. A wrong code returns
-- {verified:false, error, field, attemptsLeft}; the fifth failure deletes the draft.
-- ---------------------------------------------------------------------------------------------
create function public.signup_verify(p_signup_id uuid, p_email_code_hash bytea, p_phone_code_hash bytea) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  d public.signup_drafts%rowtype;
  v_email_ok boolean;
  v_phone_ok boolean;
  v_failed int;
begin
  select * into d from public.signup_drafts where id = p_signup_id for update;
  if not found or d.expires_at <= internal.now() then
    raise exception using errcode = 'PT404', message = 'signup.errors.expired';
  end if;
  if d.verified_at is not null then
    return pg_catalog.jsonb_build_object('verified', true);
  end if;
  v_email_ok := internal.hash_equals(d.email_code_hash, p_email_code_hash);
  v_phone_ok := internal.hash_equals(d.phone_code_hash, p_phone_code_hash);
  if v_email_ok and v_phone_ok then
    update public.signup_drafts set verified_at = internal.now() where id = p_signup_id;
    return pg_catalog.jsonb_build_object('verified', true);
  end if;
  v_failed := d.failed_attempts + 1;
  if v_failed >= 5 then
    delete from public.signup_drafts where id = p_signup_id;
    return pg_catalog.jsonb_build_object('verified', false, 'error', 'signup.errors.tooManyAttempts', 'field', null, 'attemptsLeft', 0);
  end if;
  update public.signup_drafts set failed_attempts = v_failed where id = p_signup_id;
  return pg_catalog.jsonb_build_object('verified', false, 'error', 'signup.errors.wrongCode',
    'field', case when not v_email_ok then 'emailCode' else 'phoneCode' end, 'attemptsLeft', 5 - v_failed);
end $$;

-- ---------------------------------------------------------------------------------------------
-- signup_finalize(p_signup_id, p_auth_user_id): one transaction. The edge function has created the
-- auth.users row (tests insert it). The answer is the same for a new and an existing e-mail or
-- phone: for an existing account (or a null user id) nothing is written and the draft is deleted.
-- ---------------------------------------------------------------------------------------------
create function public.signup_finalize(p_signup_id uuid, p_auth_user_id uuid) returns jsonb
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
                              display_name_en, display_name_bg, member_type, status, dem_id, chapter_id, is_fictional)
  values (p_auth_user_id, internal.new_username(d.first_name, d.last_name), d.first_name, d.first_name, d.last_name, d.last_name,
          v_name_en, v_name_en, d.member_type, 'pending', null, d.chapter_id, false);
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

-- ---------------------------------------------------------------------------------------------
create function public.invitation_preview(p_token text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  i public.invitations%rowtype;
  v_chapter public.chapters%rowtype;
  v_local text;
begin
  select * into i from public.invitations x
   where x.token_hash = internal.invitation_token_hash(coalesce(p_token, ''))
     and x.status = 'pending' and x.expires_at > internal.now();
  if not found then
    perform internal.raise_not_found('invitations.errors.invalidLink');
  end if;
  select * into v_chapter from public.chapters c where c.id = i.chapter_id;
  v_local := pg_catalog.split_part(i.email::text, '@', 1);
  return pg_catalog.jsonb_build_object(
    'valid', true,
    'chapterName', internal.loc(v_chapter.name_en, v_chapter.name_bg),
    'memberType', i.member_type,
    'inviterName', i.inviter_name,
    'expiresAt', internal.iso(i.expires_at),
    'emailHint', pg_catalog.left(v_local, 1) || '***@' || pg_catalog.split_part(i.email::text, '@', 2));
end $$;

-- ---------------------------------------------------------------------------------------------
create function public.purge_expired_accounts_data() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_drafts int;
  v_limits int;
begin
  delete from public.signup_drafts where expires_at < internal.now() - interval '1 day';
  get diagnostics v_drafts = row_count;
  delete from public.rate_limits where window_start < internal.now() - interval '1 day';
  get diagnostics v_limits = row_count;
  return pg_catalog.jsonb_build_object('drafts', v_drafts, 'rateLimits', v_limits);
end $$;

revoke all on function internal.accounts_invalid(text, text), internal.invitation_token_hash(text) from public, anon, authenticated;
revoke all on function public.signup_options(), public.invitation_preview(text),
  public.signup_start(jsonb, text, bytea, bytea), public.signup_resend(uuid, bytea, bytea),
  public.signup_verify(uuid, bytea, bytea), public.signup_finalize(uuid, uuid), public.purge_expired_accounts_data()
  from public, anon, authenticated;
grant execute on function public.signup_options(), public.invitation_preview(text) to anon, authenticated;
grant execute on function public.signup_start(jsonb, text, bytea, bytea), public.signup_resend(uuid, bytea, bytea),
  public.signup_verify(uuid, bytea, bytea), public.signup_finalize(uuid, uuid), public.purge_expired_accounts_data()
  to service_role;
