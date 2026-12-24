-- The claim (M2d.1): a pre-loaded person turns the record into an account at first sign-in. An invitation of kind
-- claim goes through the existing signup pipeline: invitation_preview, signup_start and signup_finalize are
-- replaced here, each copied from its latest definition and changed only by the hunks the report lists
-- (supabase/tests/database/93_people_claim.sql proves the behaviour). Then claim_mine, claim_confirm and
-- claim_set_step serve the first sign-in wizard.
--
--   invitation_preview  <- 20260101500040_accounts_signup_rpcs.sql
--   signup_start        <- 20260101910020_members_language.sql
--   signup_finalize     <- 20260101910020_members_language.sql

-- ---------------------------------------------------------------------------------------------
-- A parent is invited by a minor's claim: one minor_claim invitation per parent address, a note when the parent
-- already has an account or an invitation, the one-time link queued in the e-mail outbox (bilingual: the parent
-- has no language yet). The raw token lives only in that outbox row (service role) until the sender has sent it.
-- ---------------------------------------------------------------------------------------------
create function internal.minor_parent_invite(p_child uuid, p_person_id uuid, p_email text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  c public.members%rowtype;
  p public.person_records%rowtype;
  v_email text := pg_catalog.lower(pg_catalog.btrim(p_email));
  v_token text;
  v_inv public.invitations%rowtype;
  v_note text;
begin
  select * into c from public.members m where m.user_id = p_child;
  select * into p from public.person_records x where x.id = p_person_id;
  if exists (select 1 from public.member_private mp join public.members pm on pm.user_id = mp.user_id
              where mp.email = v_email and pm.member_type = 'parent') then
    v_note := 'parent_account';
  elsif exists (select 1 from public.invitations i where i.email = v_email and i.status = 'pending' and i.kind = 'minor_claim'
                   and i.expires_at > internal.now()) then
    v_note := 'parent_invited';
  else
    -- a lapsed registry invitation of this address is closed; a staff one keeps the address
    update public.invitations set status = 'revoked', revoked_at = internal.now()
     where status = 'pending' and expires_at <= internal.now() and kind <> 'staff' and email = v_email;
    if exists (select 1 from public.invitations i where i.email = v_email and i.status = 'pending') then
      v_note := 'parent_email_in_use';
    else
      v_token := internal.new_invitation_token();
      insert into public.invitations (token_hash, email, member_type, chapter_id, child_dem_id, invited_by, inviter_name, pre_approved,
                                      expires_at, kind, child_user_id)
      values (internal.invitation_token_hash(v_token), v_email, 'parent', c.chapter_id, pg_catalog.upper(p.dem_id), p_child,
              internal.loc(c.display_name_en, c.display_name_bg), false,
              internal.now() + pg_catalog.make_interval(days => internal.people_const('CLAIM_TTL_DAYS')), 'minor_claim', p_child)
      returning * into v_inv;
      insert into public.email_outbox (user_id, to_email, category, key, params, mode)
      values (null, v_email, 'account', 'peopleDb.notifications.parentInvite',
              pg_catalog.jsonb_build_object('invitationId', v_inv.id, 'childFirstName', pg_catalog.jsonb_build_object('en', c.first_name_en, 'bg', c.first_name_bg),
                                            'link', '/invite/' || v_token, 'languages', pg_catalog.jsonb_build_array('bg', 'en')),
              'immediate');
      perform internal.audit_append('parent.invited', 'member', p_child::text, c.chapter_id, p_child, 'peopleDb.audit.parentInvited', '{}',
        pg_catalog.jsonb_build_object('count', 1), null, true);
    end if;
  end if;
  update public.person_records set parent_email = v_email, minor_review_note = v_note where id = p_person_id;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Called by signup_finalize before the draft is deleted. For every signup it writes the three consent rows of
-- the single box with one batch id (member_consents is append-only, but the member is still pending, so the rows
-- finalize wrote are replaced). For a claim it binds the person to the account, applies the effective member
-- type, copies the record's address, writes person.claimed and, for a minor, invites the parent. A claimant under
-- PARENT_CONSENT_AGE has no consent rows: a parent gives them (parent_consent_give).
-- ---------------------------------------------------------------------------------------------
create function internal.person_claim_apply(p_signup_id uuid, p_uid uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  d public.signup_drafts%rowtype;
  v_inv public.invitations%rowtype;
  p public.person_records%rowtype;
  m public.members%rowtype;
  v_batch uuid := pg_catalog.gen_random_uuid();
  v_claim boolean;
  v_age int;
  v_type text;
  v_name_bg_first text;
  v_name_bg_last text;
begin
  select * into d from public.signup_drafts x where x.id = p_signup_id;
  if not found then
    return;
  end if;
  if d.invitation_id is not null then
    select * into v_inv from public.invitations i where i.id = d.invitation_id;
  end if;
  v_claim := coalesce(v_inv.kind = 'claim', false);
  v_age := internal.age_on(d.birth_date, internal.sofia_date());

  delete from public.member_consents where user_id = p_uid;
  if not (v_claim and v_age < app.limit('PARENT_CONSENT_AGE')) then
    insert into public.member_consents (user_id, kind, version, granted, accepted_at, batch_id)
    select p_uid, c.key, c.value #>> '{}', true, d.verified_at, v_batch from pg_catalog.jsonb_each(d.consents) c
     where pg_catalog.jsonb_typeof(c.value) = 'string';
  end if;
  if not v_claim then
    return;
  end if;

  select * into p from public.person_records x where x.id = v_inv.person_id for update;
  select * into m from public.members x where x.user_id = p_uid for update;
  v_type := case when p.member_type = 'active'
                   and internal.age_on(coalesce(p.birth_date, d.birth_date), internal.sofia_date()) >= app.limit('SENIOR_AGE')
                 then 'senior' else p.member_type end;
  v_name_bg_first := coalesce(p.first_name_bg, m.first_name_bg);
  v_name_bg_last := coalesce(p.last_name_bg, m.last_name_bg);
  update public.members
     set member_type = v_type, first_name_bg = v_name_bg_first, last_name_bg = v_name_bg_last,
         display_name_bg = v_name_bg_first || ' ' || v_name_bg_last, is_fictional = p.is_fictional
   where user_id = p_uid;
  update public.member_private
     set address = coalesce(address, nullif(pg_catalog.concat_ws(', ', p.address_line, p.city, p.postal_code, p.country), ''))
   where user_id = p_uid;
  update public.person_records
     set claimed_user_id = p_uid, claimed_at = internal.now(), claim_step = 'confirm', claim_confirmed_at = null,
         birth_date_self_declared = case when birth_date is null then true else birth_date_self_declared end,
         birth_date = coalesce(birth_date, d.birth_date), phone = coalesce(phone, d.phone), parent_email = d.parent_email,
         minor_review_note = null
   where id = p.id;
  perform internal.audit_append('person.claimed', 'person', p.id::text, p.chapter_id, p_uid, 'peopleDb.audit.claimed', '{}',
    pg_catalog.jsonb_build_object('memberType', v_type), null, true);
  if v_age < app.limit('ADULT_AGE') and d.parent_email is not null then
    perform internal.minor_parent_invite(p_uid, p.id, d.parent_email::text);
  end if;
end $$;

-- ---------------------------------------------------------------------------------------------
-- The signed-in member's own person record for the first sign-in wizard (never restricted data).
-- ---------------------------------------------------------------------------------------------
create function internal.claim_json(p_uid uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  p public.person_records%rowtype;
  mp public.member_private%rowtype;
  c public.chapters%rowtype;
  v_missing jsonb := '[]'::jsonb;
begin
  select * into p from public.person_records x where x.claimed_user_id = p_uid;
  if not found then
    return pg_catalog.jsonb_build_object('person', null, 'missingFields', '[]'::jsonb, 'step', 'done');
  end if;
  select * into mp from public.member_private x where x.user_id = p_uid;
  select * into c from public.chapters x where x.id = p.chapter_id;
  if mp.birth_date is null then v_missing := v_missing || '"birthDate"'::jsonb; end if;
  if mp.phone is null then v_missing := v_missing || '"phone"'::jsonb; end if;
  if mp.address is null then v_missing := v_missing || '"address"'::jsonb; end if;
  return pg_catalog.jsonb_build_object(
    'person', pg_catalog.jsonb_build_object(
      'id', p.id,
      'demId', p.dem_id,
      'firstName', internal.loc(p.first_name_en, coalesce(p.first_name_bg, p.first_name_en)),
      'lastName', internal.loc(p.last_name_en, coalesce(p.last_name_bg, p.last_name_en)),
      'memberType', (select m.member_type from public.members m where m.user_id = p_uid),
      'chapterId', p.chapter_id,
      'chapterKind', c.kind,
      'chapterName', internal.loc(c.name_en, c.name_bg),
      'birthDate', mp.birth_date,
      'email', mp.email::text,
      'phone', mp.phone,
      'address', pg_catalog.jsonb_build_object('line', mp.address, 'city', null, 'postalCode', null, 'country', null),
      'confirmedAt', case when p.claim_confirmed_at is null then null else internal.iso(p.claim_confirmed_at) end,
      'corrections', p.corrections),
    'missingFields', v_missing,
    'step', p.claim_step);
end $$;

create function public.claim_mine() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not exists (select 1 from public.members m where m.user_id = v_uid and m.status in ('pending', 'active')) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  return internal.claim_json(v_uid);
end $$;

-- Records the confirmation and what the person fills in: an address, a birth date when none is on file (a changed
-- one is refused), a correction note (stored for the admins, never applied). The phone is never written here: a new
-- number goes through the confirmed-phone flow of the account.
create function public.claim_confirm(p jsonb, p_request_id uuid default null) returns jsonb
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
    perform internal.raise_conflict('peopleDb.errors.phoneNeedsVerification');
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

create function public.claim_set_step(p_step text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  if p_step is null or p_step not in ('confirm', 'photo', 'enrichment', 'chapter', 'questionnaire', 'done') then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('step', 'invalid'));
  end if;
  update public.person_records set claim_step = p_step where claimed_user_id = v_uid;
  if not found then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  return internal.claim_json(v_uid);
end $$;

-- ---------------------------------------------------------------------------------------------
create or replace function public.invitation_preview(p_token text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  i public.invitations%rowtype;
  v_chapter public.chapters%rowtype;
  v_local text;
  v_person public.person_records%rowtype;
  v_birth date;
  v_age int;
  v_needs boolean := false;
  v_minor boolean := false;
begin
  select * into i from public.invitations x
   where x.token_hash = internal.invitation_token_hash(coalesce(p_token, ''))
     and x.status = 'pending' and x.expires_at > internal.now();
  if not found then
    perform internal.raise_not_found('invitations.errors.invalidLink');
  end if;
  if i.kind = 'claim' then
    select * into v_person from public.person_records x where x.id = i.person_id;
    if not found or internal.person_claim_state(v_person) in ('claimed', 'minor_waiting') then
      perform internal.raise_not_found('invitations.errors.invalidLink');
    end if;
    i.chapter_id := v_person.chapter_id;
    v_birth := internal.person_birth_date(v_person);
    v_needs := v_birth is null;
    v_age := internal.age_on(v_birth, internal.sofia_date());
    v_minor := case when v_birth is not null then v_age < app.limit('ADULT_AGE') else v_person.member_type = 'active' end;
  end if;
  select * into v_chapter from public.chapters c where c.id = i.chapter_id;
  v_local := pg_catalog.split_part(i.email::text, '@', 1);
  return pg_catalog.jsonb_build_object(
    'valid', true,
    'chapterName', internal.loc(v_chapter.name_en, v_chapter.name_bg),
    'memberType', i.member_type,
    'inviterName', i.inviter_name,
    'expiresAt', internal.iso(i.expires_at),
    'emailHint', pg_catalog.left(v_local, 1) || '***@' || pg_catalog.split_part(i.email::text, '@', 2),
    'kind', i.kind,
    'needsBirthDate', v_needs,
    'isMinor', v_minor,
    'underParentConsentAge', v_birth is not null and v_age < app.limit('PARENT_CONSENT_AGE'),
    'requiresParentEmail', v_minor);
end $$;


-- ---------------------------------------------------------------------------------------------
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
  v_person public.person_records%rowtype;
  v_parent text;
  v_age int;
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
    -- A claim is bound to one person: the record, not the form, decides member type, chapter, names and DeM ID;
    -- the birth date comes from the record when present and from the form otherwise. A parent invited by a
    -- minor's claim is bound to that child.
    if v_inv.kind = 'claim' then
      select * into v_person from public.person_records x where x.id = v_inv.person_id for update;
      if not found or internal.person_claim_state(v_person) in ('claimed', 'minor_waiting') then
        perform internal.accounts_invalid('invitations.errors.invalidLink', 'invitationToken');
      end if;
      if v_person.dem_id is null then
        perform internal.accounts_invalid('peopleDb.errors.demIdMissing', 'demId');
      end if;
      v_type := v_person.member_type;
      v_chapter := v_person.chapter_id;
      v_first := pg_catalog.btrim(v_person.first_name_en);
      v_last := pg_catalog.btrim(v_person.last_name_en);
      v_dem := pg_catalog.upper(v_person.dem_id);
      v_child := null;
      v_birth := coalesce(internal.person_birth_date(v_person), v_birth);
    elsif v_inv.kind = 'minor_claim' then
      v_type := 'parent';
      v_child := pg_catalog.upper(v_inv.child_dem_id);
      v_dem := null;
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
  if v_inv.kind = 'claim' then
    -- under 18 on the Sofia date: a parent's address is required; the claim of a minor is never pre-approved
    v_age := internal.age_on(v_birth, internal.sofia_date());
    if v_age < app.limit('ADULT_AGE') then
      v_parent := pg_catalog.lower(pg_catalog.btrim(coalesce(p ->> 'parentEmail', '')));
      if v_parent !~ '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$' or pg_catalog.char_length(v_parent) > 254 or v_parent = v_email then
        perform internal.accounts_invalid('peopleDb.errors.parentEmailRequired', 'parentEmail');
      end if;
      if v_inv.pre_approved then
        update public.invitations set pre_approved = false where id = v_inv.id;
      end if;
    end if;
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
    else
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
                                    password_hash, invitation_id, consents, email_code_hash, phone_code_hash, expires_at, last_sent_at, language, parent_email)
  values (v_type, v_first, v_last, v_birth, v_chapter, v_dem, v_child, v_email, v_phone,
          extensions.crypt(v_password, extensions.gen_salt('bf', 8)), v_inv.id, v_versions,
          p_email_code_hash, p_phone_code_hash, v_expires, internal.now(), v_lang, v_parent)
  returning id into v_id;
  return pg_catalog.jsonb_build_object('signupId', v_id, 'expiresAt', internal.iso(v_expires));
end $$;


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

revoke all on function internal.minor_parent_invite(uuid, uuid, text), internal.person_claim_apply(uuid, uuid), internal.claim_json(uuid)
  from public, anon, authenticated;
revoke all on function public.claim_mine(), public.claim_confirm(jsonb, uuid), public.claim_set_step(text) from public, anon;
grant execute on function public.claim_mine(), public.claim_confirm(jsonb, uuid), public.claim_set_step(text) to authenticated;
revoke all on function public.invitation_preview(text) from public;
grant execute on function public.invitation_preview(text) to anon, authenticated;
revoke all on function public.signup_start(jsonb, text, bytea, bytea), public.signup_finalize(uuid, uuid) from public, anon, authenticated;
grant execute on function public.signup_start(jsonb, text, bytea, bytea), public.signup_finalize(uuid, uuid) to service_role;
