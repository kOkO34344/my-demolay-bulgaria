-- Email code only at launch (band 93, DECISIONS 2026-12-23). The production project has no SMS provider, so members
-- confirm their identity with the email code alone and the phone number is saved without a code, marked unverified.
-- SMS stays built: one switch brings it back.
--
-- The switch is the row internal.settings ('phone_verification', 'on'). Without the row, or with any other value,
-- SMS verification is OFF. internal.phone_verification_on() is the only reader. Turning SMS on later is one
-- statement, not a migration (docs/PRODUCTION-RUNBOOK.md):
--   insert into internal.settings (key, value) values ('phone_verification', 'on')
--   on conflict (key) do update set value = excluded.value;
-- With SMS off:
--  * signup_verify compares the email code only; the signup function sends no text and creates the GoTrue user
--    without a phone (service_phone_verification tells it which mode applies);
--  * a request in the verification queue has phone_verified_at null (the column is nullable now; a trigger
--    clears it on every insert while the switch is off, so the finalize and claim paths need no copy of their own);
--  * claim_confirm saves a supplied phone number (it refused one without a code before);
--  * member_phone_set changes the profile number without a code (audited, unverified);
--  * sync_member_contact skips the phone while the switch is off (a stale confirmed GoTrue phone must not overwrite a
--    number saved by member_phone_set); member_phone_set also clears the user's GoTrue phone.
-- With SMS on, every one of these behaves as before.
--
-- A MISSING ROW MEANS OFF. An environment that already ran with SMS on (a local full stack, staging with a provider)
-- must insert the row 'on' before or together with this migration, or it turns SMS off when this applies
-- (scripts/stack-prepare.mjs does it for local stacks; docs/PRODUCTION-RUNBOOK.md for the rest).
--
-- Phone squatting: with SMS off a number is not proof of possession, so the email is the identity. signup_finalize
-- ignores a phone match while the switch is off, and member_phone_set and claim_confirm refuse a number another user
-- holds (peopleDb.errors.phoneInUse, no hint whose).

create function internal.phone_verification_on() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select s.value = 'on' from internal.settings s where s.key = 'phone_verification'), false)
$$;
revoke all on function internal.phone_verification_on() from public, anon, authenticated;

-- A phone number as people type it, reduced to + and digits.
create function internal.phone_plain(p_phone text) returns text
language sql immutable set search_path = '' as $$
  select pg_catalog.regexp_replace(pg_catalog.btrim(coalesce(p_phone, '')), '[\s().-]', '', 'g')
$$;
revoke all on function internal.phone_plain(text) from public, anon, authenticated;

-- What the signup function asks before it sends a text.
create function public.service_phone_verification() returns boolean
language sql stable security definer set search_path = '' as $$
  select internal.phone_verification_on()
$$;
revoke all on function public.service_phone_verification() from public, anon, authenticated;
grant execute on function public.service_phone_verification() to service_role;

-- ---------------------------------------------------------------------------------------------
-- signup_requests: the phone may be unverified.
-- ---------------------------------------------------------------------------------------------
alter table public.signup_requests alter column phone_verified_at drop not null;

create function internal.signup_requests_phone_switch() returns trigger
language plpgsql set search_path = '' as $$
begin
  if not internal.phone_verification_on() then
    new.phone_verified_at := null;
  end if;
  return new;
end $$;
revoke all on function internal.signup_requests_phone_switch() from public, anon, authenticated;
create trigger signup_requests_phone_switch before insert on public.signup_requests
  for each row execute function internal.signup_requests_phone_switch();

-- The mode signup_verify applied, kept on the draft: the function creates the GoTrue user and finalize writes the
-- request from this, never from a second read of the switch (it may flip in between).
alter table public.signup_drafts add column phone_code_required boolean;

-- ---------------------------------------------------------------------------------------------
-- signup_verify: copied from 20260101500040 (its last definition); only the phone comparison differs.
-- ---------------------------------------------------------------------------------------------
create or replace function public.signup_verify(p_signup_id uuid, p_email_code_hash bytea, p_phone_code_hash bytea) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  d public.signup_drafts%rowtype;
  v_email_ok boolean;
  v_phone_ok boolean;
  v_required boolean;
  v_failed int;
begin
  select * into d from public.signup_drafts where id = p_signup_id for update;
  if not found or d.expires_at <= internal.now() then
    raise exception using errcode = 'PT404', message = 'signup.errors.expired';
  end if;
  if d.verified_at is not null then
    return pg_catalog.jsonb_build_object('verified', true, 'phoneVerified', coalesce(d.phone_code_required, false));
  end if;
  v_required := internal.phone_verification_on();
  v_email_ok := internal.hash_equals(d.email_code_hash, p_email_code_hash);
  -- With SMS off no text was sent, so the phone code is not asked for.
  v_phone_ok := not v_required or internal.hash_equals(d.phone_code_hash, p_phone_code_hash);
  if v_email_ok and v_phone_ok then
    update public.signup_drafts set verified_at = internal.now(), phone_code_required = v_required where id = p_signup_id;
    return pg_catalog.jsonb_build_object('verified', true, 'phoneVerified', v_required);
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
revoke all on function public.signup_verify(uuid, bytea, bytea) from public, anon, authenticated;
grant execute on function public.signup_verify(uuid, bytea, bytea) to service_role;

-- ---------------------------------------------------------------------------------------------
-- claim_confirm: copied from 20260101930080 (its last definition). The marked block differs.
-- ---------------------------------------------------------------------------------------------
create or replace function public.claim_confirm(p jsonb, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_key text;
  pr public.person_records%rowtype;
  mp public.member_private%rowtype;
  m public.members%rowtype;
  v_corr text;
  v_addr text;
  v_birth date;
  v_parent text;
  v_age int;
  v_fields text[] := '{}';
  v_supplied boolean := false;
  v_phone text;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  if p is null or pg_catalog.jsonb_typeof(p) <> 'object' then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('p', 'object'));
  end if;
  for v_key in select k from pg_catalog.jsonb_object_keys(p) k loop
    if v_key not in ('phone', 'address', 'birthDate', 'corrections', 'parentEmail') then
      perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object(v_key, 'notEditable'));
    end if;
  end loop;
  select * into pr from public.person_records x where x.claimed_user_id = v_uid for update;
  if not found then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  select * into mp from public.member_private x where x.user_id = v_uid for update;
  select * into m from public.members x where x.user_id = v_uid;

  v_corr := internal.people_text(p, 'corrections');
  if v_corr is not null and pg_catalog.char_length(v_corr) > 500 then
    perform internal.raise_validation('validation.tooLong', pg_catalog.jsonb_build_object('corrections', pg_catalog.jsonb_build_object('count', 500)));
  end if;
  if p ? 'phone' and nullif(pg_catalog.btrim(p ->> 'phone'), '') is not null and mp.phone is null then
    if internal.phone_verification_on() then
      perform internal.raise_conflict('peopleDb.errors.phoneNeedsVerification');
    end if;
    -- Email code only (DECISIONS 2026-12-23): the number is saved without a code and stays unverified.
    v_phone := internal.phone_plain(p ->> 'phone');
    if v_phone !~ '^\+[1-9][0-9]{7,14}$' then
      perform internal.accounts_invalid('messages.validation.phoneFormat', 'phone');
    end if;
    if exists (select 1 from public.member_private o where o.phone = v_phone and o.user_id <> v_uid) then
      perform internal.raise_conflict('peopleDb.errors.phoneInUse');
    end if;
  end if;
  if p ? 'address' then
    if pg_catalog.jsonb_typeof(p -> 'address') <> 'object' then
      perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('address', 'object'));
    end if;
    v_addr := nullif(pg_catalog.concat_ws(', ', internal.people_text(p -> 'address', 'line'), internal.people_text(p -> 'address', 'city'),
                                          internal.people_text(p -> 'address', 'postalCode'), internal.people_text(p -> 'address', 'country')), '');
    if v_addr is not null and pg_catalog.char_length(v_addr) > 300 then
      perform internal.raise_validation('validation.tooLong', pg_catalog.jsonb_build_object('address', pg_catalog.jsonb_build_object('count', 300)));
    end if;
  end if;
  if p ? 'birthDate' then
    v_birth := internal.try_date(p ->> 'birthDate');
    if v_birth is null then
      perform internal.raise_validation('validation.invalidDate', pg_catalog.jsonb_build_object('birthDate', 'invalid'));
    end if;
    if mp.birth_date is not null and mp.birth_date <> v_birth then
      perform internal.raise_conflict('peopleDb.errors.birthDateOnFile');
    end if;
    if mp.birth_date is null then
      v_age := internal.age_on(v_birth, internal.sofia_date());
      if v_age is null or v_age < app.limit('MIN_AGE') or v_age > 110 then
        perform internal.raise_validation('signup.errors.tooYoung', pg_catalog.jsonb_build_object('birthDate', 'invalid'));
      end if;
      if v_age < app.limit('ADULT_AGE') then
        v_parent := pg_catalog.lower(pg_catalog.btrim(coalesce(p ->> 'parentEmail', '')));
        if v_parent !~ '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$' or pg_catalog.char_length(v_parent) > 254 or v_parent = pg_catalog.lower(mp.email::text) then
          perform internal.raise_validation('peopleDb.errors.parentEmailRequired', pg_catalog.jsonb_build_object('field', 'parentEmail'));
        end if;
      end if;
      v_supplied := true;
    end if;
  end if;

  -- writes
  if v_phone is not null then
    update public.member_private set phone = v_phone where user_id = v_uid;
    v_fields := pg_catalog.array_append(v_fields, 'phone');
  end if;
  if v_addr is not null and v_addr is distinct from mp.address then
    update public.member_private set address = v_addr where user_id = v_uid;
    v_fields := pg_catalog.array_append(v_fields, 'address');
  end if;
  if v_supplied then
    update public.member_private set birth_date = v_birth where user_id = v_uid;
    update public.person_records set birth_date = v_birth, birth_date_self_declared = true where id = pr.id;
    v_fields := pg_catalog.array_append(v_fields, 'birthDate');
    if v_age < app.limit('ADULT_AGE') then
      -- the claim goes back to the minor path: pending, a parent invited, a verifier decides
      if m.status = 'active' then
        update public.members set status = 'pending', status_changed_at = internal.now(), status_changed_by = null where user_id = v_uid;
        insert into public.member_status_events (user_id, from_status, to_status, reason, actor_id)
        values (v_uid, 'active', 'pending', 'minor_claim', null);
        insert into public.signup_requests (user_id, chapter_id, email_verified_at, phone_verified_at, claimed_dem_id, invitation_id, invited_by)
        values (v_uid, m.chapter_id, internal.now(), internal.now(), pg_catalog.upper(pr.dem_id), null, null)
        on conflict (user_id) do nothing;
        perform internal.audit_append('member.status_changed', 'member', v_uid::text, m.chapter_id, v_uid, 'messages.audit.memberStatusChanged',
          '{}', pg_catalog.jsonb_build_object('from', 'active', 'to', 'pending', 'via', 'claim'), null, true);
      end if;
      perform internal.minor_parent_invite(v_uid, pr.id, v_parent);
    end if;
  end if;
  if v_fields <> '{}' then
    perform internal.audit_append(case when v_supplied then 'person.birth_date_supplied' else 'member.profile_updated' end,
      'member', v_uid::text, m.chapter_id, v_uid, case when v_supplied then 'peopleDb.audit.birthDateSupplied' else 'messages.audit.profileUpdated' end,
      '{}', pg_catalog.jsonb_build_object('fields', pg_catalog.to_jsonb(v_fields)), null, false, p_request_id);
  end if;
  update public.person_records
     set claim_confirmed_at = internal.now(),
         corrections = case when p ? 'corrections' then v_corr else corrections end,
         claim_step = case when claim_step = 'confirm' then internal.claim_next_step('confirm') else claim_step end
   where id = pr.id;
  return internal.claim_json(v_uid);
end $$;

revoke all on function public.claim_confirm(jsonb, uuid) from public, anon;
grant execute on function public.claim_confirm(jsonb, uuid) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- signup_finalize: copied from 20260101930080 (its last definition). Two differences: a phone match is an existing
-- account only while SMS is on (with it off the email is the identity, so a number cannot be squatted), and the
-- request's phone date follows the mode signup_verify applied.
-- ---------------------------------------------------------------------------------------------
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
     or exists (select 1 from public.member_private mp where mp.email = d.email
                  or (internal.phone_verification_on() and mp.phone = d.phone)) then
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
  values (p_auth_user_id, d.chapter_id, internal.now(), d.verified_at, case when d.phone_code_required then d.verified_at end,
          v_dem, v_child, v_inv.id, v_inv.invited_by);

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

  perform internal.person_claim_apply(p_signup_id, p_auth_user_id);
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
revoke all on function public.signup_finalize(uuid, uuid) from public, anon, authenticated;
grant execute on function public.signup_finalize(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------------------------
-- sync_member_contact: copied from 20260101910030 (its last definition); the phone branch needs the switch on.
-- ---------------------------------------------------------------------------------------------
create or replace function internal.sync_member_contact() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_member public.members%rowtype;
  v_stored public.member_private%rowtype;
  v_phone text;
begin
  select * into v_member from public.members m where m.user_id = new.id;
  if not found then
    return new;
  end if;
  select * into v_stored from public.member_private p where p.user_id = new.id;
  if not found then
    return new;
  end if;

  -- GoTrue keeps a phone as E.164 digits without '+'; SQL stores it with '+'.
  v_phone := case when coalesce(new.phone, '') <> '' then '+' || pg_catalog.ltrim(new.phone, '+') else null end;
  -- Only with SMS on: otherwise the stored number was saved without a code and GoTrue's copy is stale.
  if internal.phone_verification_on() and v_phone is not null and new.phone_confirmed_at is not null and v_phone is distinct from v_stored.phone then
    update public.member_private set phone = v_phone where user_id = new.id;
    perform internal.audit_append('member.phone_changed', 'member', new.id::text, v_member.chapter_id, new.id,
      'dbCore.audit.phoneChanged', pg_catalog.jsonb_build_object('masked', '***' || pg_catalog.right(v_phone, 2)),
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
revoke all on function internal.sync_member_contact() from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- member_phone_set: the profile's phone change while SMS is off. The number is validated and saved
-- as it is; nothing marks it verified. With SMS on the change goes through GoTrue and its code.
-- ---------------------------------------------------------------------------------------------
create function public.member_phone_set(p_phone text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_phone text;
  v_chapter uuid;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  if internal.phone_verification_on() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'phone_code_required');
  end if;
  v_phone := internal.phone_plain(p_phone);
  if v_phone !~ '^\+[1-9][0-9]{7,14}$' then
    perform internal.accounts_invalid('messages.validation.phoneFormat', 'phone');
  end if;
  select m.chapter_id into v_chapter from public.members m where m.user_id = v_uid;
  if not found then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if exists (select 1 from public.member_private mp where mp.user_id = v_uid and mp.phone = v_phone) then
    return pg_catalog.jsonb_build_object('changed', false);
  end if;
  if exists (select 1 from public.member_private o where o.phone = v_phone and o.user_id <> v_uid) then
    perform internal.raise_conflict('peopleDb.errors.phoneInUse');
  end if;
  -- At most 5 changes an hour for one member (a literal: app.limits is generated and fixed by earlier migrations).
  perform internal.rate_limit_hit('phone_set', v_uid::text, 5);
  update public.member_private set phone = v_phone where user_id = v_uid;
  -- GoTrue keeps no phone for this member while SMS is off: a stale confirmed one must never be synced back.
  if pg_catalog.to_regclass('auth.users') is not null then
    execute pg_catalog.format('update auth.users set phone = null, phone_confirmed_at = null, phone_change = '''', phone_change_token = '''' '
                              'where id = %L and (phone is not null or phone_confirmed_at is not null or coalesce(phone_change, '''') <> '''')', v_uid);
  end if;
  perform internal.audit_append('member.phone_changed', 'member', v_uid::text, v_chapter, v_uid,
    'dbCore.audit.phoneChanged', pg_catalog.jsonb_build_object('masked', '***' || pg_catalog.right(v_phone, 2)),
    pg_catalog.jsonb_build_object('fields', pg_catalog.jsonb_build_array('phone'), 'verified', false), null, false);
  perform internal.notify_users(array[v_uid], 'account', 'dbCore.notifications.phoneChanged');
  return pg_catalog.jsonb_build_object('changed', true);
end $$;
revoke all on function public.member_phone_set(text) from public, anon;
grant execute on function public.member_phone_set(text) to authenticated;

