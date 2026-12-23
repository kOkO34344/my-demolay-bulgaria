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
--  * sync_member_contact is left alone: it is the SMS-on path (a confirmed GoTrue phone).
-- With SMS on, every one of these behaves as before.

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

-- ---------------------------------------------------------------------------------------------
-- signup_verify: copied from 20260101500040 (its last definition); only the phone comparison differs.
-- ---------------------------------------------------------------------------------------------
create or replace function public.signup_verify(p_signup_id uuid, p_email_code_hash bytea, p_phone_code_hash bytea) returns jsonb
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
  -- With SMS off no text was sent, so the phone code is not asked for.
  v_phone_ok := not internal.phone_verification_on() or internal.hash_equals(d.phone_code_hash, p_phone_code_hash);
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
  update public.member_private set phone = v_phone where user_id = v_uid;
  perform internal.audit_append('member.phone_changed', 'member', v_uid::text, v_chapter, v_uid,
    'dbCore.audit.phoneChanged', pg_catalog.jsonb_build_object('masked', '***' || pg_catalog.right(v_phone, 2)),
    pg_catalog.jsonb_build_object('fields', pg_catalog.jsonb_build_array('phone'), 'verified', false), null, false);
  return pg_catalog.jsonb_build_object('changed', true);
end $$;
revoke all on function public.member_phone_set(text) from public, anon;
grant execute on function public.member_phone_set(text) to authenticated;

