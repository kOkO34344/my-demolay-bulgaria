-- First sign-in questions, parent consent flag and the enrichment person id (M2d owner amendments, 23 December 2026).

-- person_json (20260101930060): adds confirmFields, the questions the person is still to answer at first sign-in.
create or replace function internal.person_json(p public.person_records) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_state text := internal.person_claim_state(p);
  v_acct boolean := v_state in ('claimed', 'minor_waiting');
  mp public.member_private%rowtype;
  v_birth date := internal.person_birth_date(p);
  v_age int := internal.person_age(p);
  c public.chapters%rowtype;
begin
  if v_acct then
    select * into mp from public.member_private x where x.user_id = p.claimed_user_id;
  end if;
  select * into c from public.chapters x where x.id = p.chapter_id;
  return pg_catalog.jsonb_build_object(
    'id', p.id,
    'demId', p.dem_id,
    'firstName', internal.loc(p.first_name_en, coalesce(p.first_name_bg, p.first_name_en)),
    'lastName', internal.loc(p.last_name_en, coalesce(p.last_name_bg, p.last_name_en)),
    'middleName', internal.loc(p.middle_name_en, p.middle_name_bg),
    'displayName', internal.person_display(p),
    'memberType', p.member_type,
    'effectiveMemberType', internal.person_effective_member_type(p),
    'status', internal.person_effective_status(p),
    'diStatus', p.di_status,
    'advisorStatus', p.advisor_status,
    'chapterId', p.chapter_id,
    'chapterKind', c.kind,
    'chapterCode', p.chapter_code,
    'majorityOn', p.majority_on,
    'birthDate', v_birth,
    'birthDateSelfDeclared', p.birth_date_self_declared,
    'email', case when v_acct then mp.email::text else p.email::text end,
    'phone', case when v_acct then mp.phone else p.phone end,
    'address', case when v_acct
                    then pg_catalog.jsonb_build_object('line', mp.address, 'city', null, 'postalCode', null, 'country', null)
                    else pg_catalog.jsonb_build_object('line', p.address_line, 'city', p.city, 'postalCode', p.postal_code, 'country', p.country) end,
    'positions', p.positions,
    'wave', p.rollout_wave,
    'claimState', v_state,
    'claimedAt', case when p.claimed_at is null then null else internal.iso(p.claimed_at) end,
    'claimSentAt', case when p.claim_sent_at is null then null else internal.iso(p.claim_sent_at) end,
    'claimSendCount', p.claim_send_count,
    'corrections', p.corrections,
    'isMinor', v_age is not null and v_age < app.limit('ADULT_AGE'),
    'ageBand', internal.age_band_of(v_age),
    'source', p.source,
    'ledgerMatched', p.ledger_matched,
    'confirmFields', (case when p.needs_chapter then '["chapter"]'::jsonb else '[]'::jsonb end)
                     || (case when p.needs_birth_date_confirm then '["birthDate"]'::jsonb else '[]'::jsonb end),
    'createdAt', internal.iso(p.created_at),
    'updatedAt', internal.iso(p.updated_at));
end $$;


-- person_update (20260101930070): the same function; an administrator who sets a real chapter or a birth date
-- clears the matching question. Moving a non-advisor to an at-large chapter is refused by internal.at_large_guard.
create or replace function public.person_update(p_id uuid, p jsonb, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_key text;
  v_replay boolean;
  o public.person_records%rowtype;
  n public.person_records%rowtype;
  v_state text;
  v_fields text[] := '{}';
  v_str text;
  v_chapter uuid;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  if not app.can_anywhere('person.manage') then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'person.updated');
  if p is null or pg_catalog.jsonb_typeof(p) <> 'object' or p = '{}'::jsonb then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('changes', 'object'));
  end if;
  for v_key in select k from pg_catalog.jsonb_object_keys(p) k loop
    if v_key not in ('firstNameEn', 'lastNameEn', 'middleNameEn', 'firstNameBg', 'lastNameBg', 'middleNameBg', 'chapterId', 'memberType',
                     'diStatus', 'advisorStatus', 'positions', 'email', 'phone', 'addressLine', 'city', 'postalCode', 'country',
                     'birthDate', 'demId') then
      perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object(v_key, 'notEditable'));
    end if;
  end loop;

  select * into o from public.person_records x where x.id = p_id for update;
  if not found then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  v_state := internal.person_claim_state(o);
  if v_state in ('claimed', 'minor_waiting')
     and p ?| array['email', 'phone', 'addressLine', 'city', 'postalCode', 'country', 'birthDate'] then
    perform internal.raise_conflict('peopleDb.errors.claimedContact');
  end if;
  if p ? 'demId' then
    if not app.can_anywhere('system.manage') then
      perform internal.raise_forbidden('peopleDb.errors.demIdSysadminOnly', 'permission_denied');
    end if;
    if o.dem_id is not null then
      perform internal.raise_conflict('peopleDb.errors.demIdSet');
    end if;
  end if;
  if v_replay then
    return internal.person_json(o);
  end if;

  n := o;
  if p ? 'firstNameEn' then n.first_name_en := internal.people_text(p, 'firstNameEn'); end if;
  if p ? 'lastNameEn' then n.last_name_en := internal.people_text(p, 'lastNameEn'); end if;
  if n.first_name_en is null or n.last_name_en is null then
    perform internal.raise_validation('validation.required', pg_catalog.jsonb_build_object('name', 'required'));
  end if;
  if p ? 'middleNameEn' then n.middle_name_en := internal.people_text(p, 'middleNameEn'); end if;
  if p ? 'firstNameBg' then n.first_name_bg := internal.people_text(p, 'firstNameBg'); end if;
  if p ? 'lastNameBg' then n.last_name_bg := internal.people_text(p, 'lastNameBg'); end if;
  if p ? 'middleNameBg' then n.middle_name_bg := internal.people_text(p, 'middleNameBg'); end if;
  if p ? 'chapterId' then
    v_chapter := internal.try_uuid(p ->> 'chapterId');
    if v_chapter is null or not exists (select 1 from public.chapters c where c.id = v_chapter) then
      perform internal.raise_validation('validation.selectOption', pg_catalog.jsonb_build_object('chapterId', 'invalid'));
    end if;
    n.chapter_id := v_chapter;
  end if;
  if p ? 'memberType' then
    if coalesce(p ->> 'memberType', '') not in ('active', 'senior', 'advisor') then
      perform internal.raise_validation('validation.selectOption', pg_catalog.jsonb_build_object('memberType', 'invalid'));
    end if;
    n.member_type := p ->> 'memberType';
  end if;
  if p ? 'diStatus' then n.di_status := internal.people_text(p, 'diStatus'); end if;
  if p ? 'advisorStatus' then n.advisor_status := internal.people_text(p, 'advisorStatus'); end if;
  if p ? 'positions' then
    n.positions := internal.people_array(p -> 'positions', 0, 'positions', 20);
  end if;
  if p ? 'email' then
    v_str := pg_catalog.lower(internal.people_text(p, 'email'));
    if v_str is not null and (v_str !~ '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$' or pg_catalog.char_length(v_str) > 254) then
      perform internal.raise_validation('validation.invalidEmail', pg_catalog.jsonb_build_object('email', 'invalid'));
    end if;
    n.email := v_str;
  end if;
  if p ? 'phone' then n.phone := internal.people_text(p, 'phone'); end if;
  if p ? 'addressLine' then n.address_line := internal.people_text(p, 'addressLine'); end if;
  if p ? 'city' then n.city := internal.people_text(p, 'city'); end if;
  if p ? 'postalCode' then n.postal_code := internal.people_text(p, 'postalCode'); end if;
  if p ? 'country' then n.country := internal.people_text(p, 'country'); end if;
  if p ? 'birthDate' then
    n.birth_date := internal.people_date(p ->> 'birthDate', 0, 'birthDate');
    n.birth_date_self_declared := false;
    if n.birth_date is not null and internal.age_on(n.birth_date, internal.sofia_date()) not between 0 and 110 then
      perform internal.raise_validation('validation.invalidDate', pg_catalog.jsonb_build_object('birthDate', 'invalid'));
    end if;
  end if;
  if p ? 'demId' then
    v_str := pg_catalog.upper(internal.people_text(p, 'demId'));
    if v_str is null or v_str !~ '^[0-9A-Za-z-]{3,20}$' then
      perform internal.raise_validation('signup.errors.demIdFormat', pg_catalog.jsonb_build_object('demId', 'invalid'));
    end if;
    if exists (select 1 from public.person_records x where pg_catalog.upper(x.dem_id) = v_str and x.id <> o.id)
       or exists (select 1 from public.members m where pg_catalog.upper(m.dem_id) = v_str) then
      perform internal.raise_conflict('peopleDb.errors.demIdTaken');
    end if;
    n.dem_id := v_str;
  end if;

  -- changed field names only
  if n.first_name_en is distinct from o.first_name_en then v_fields := pg_catalog.array_append(v_fields, 'firstNameEn'); end if;
  if n.last_name_en is distinct from o.last_name_en then v_fields := pg_catalog.array_append(v_fields, 'lastNameEn'); end if;
  if n.middle_name_en is distinct from o.middle_name_en then v_fields := pg_catalog.array_append(v_fields, 'middleNameEn'); end if;
  if n.first_name_bg is distinct from o.first_name_bg then v_fields := pg_catalog.array_append(v_fields, 'firstNameBg'); end if;
  if n.last_name_bg is distinct from o.last_name_bg then v_fields := pg_catalog.array_append(v_fields, 'lastNameBg'); end if;
  if n.middle_name_bg is distinct from o.middle_name_bg then v_fields := pg_catalog.array_append(v_fields, 'middleNameBg'); end if;
  if n.chapter_id is distinct from o.chapter_id then v_fields := pg_catalog.array_append(v_fields, 'chapterId'); end if;
  if n.member_type is distinct from o.member_type then v_fields := pg_catalog.array_append(v_fields, 'memberType'); end if;
  if n.di_status is distinct from o.di_status then v_fields := pg_catalog.array_append(v_fields, 'diStatus'); end if;
  if n.advisor_status is distinct from o.advisor_status then v_fields := pg_catalog.array_append(v_fields, 'advisorStatus'); end if;
  if n.positions is distinct from o.positions then v_fields := pg_catalog.array_append(v_fields, 'positions'); end if;
  if n.email is distinct from o.email then v_fields := pg_catalog.array_append(v_fields, 'email'); end if;
  if n.phone is distinct from o.phone then v_fields := pg_catalog.array_append(v_fields, 'phone'); end if;
  if n.address_line is distinct from o.address_line then v_fields := pg_catalog.array_append(v_fields, 'addressLine'); end if;
  if n.city is distinct from o.city then v_fields := pg_catalog.array_append(v_fields, 'city'); end if;
  if n.postal_code is distinct from o.postal_code then v_fields := pg_catalog.array_append(v_fields, 'postalCode'); end if;
  if n.country is distinct from o.country then v_fields := pg_catalog.array_append(v_fields, 'country'); end if;
  if n.birth_date is distinct from o.birth_date then v_fields := pg_catalog.array_append(v_fields, 'birthDate'); end if;
  if n.dem_id is distinct from o.dem_id then v_fields := pg_catalog.array_append(v_fields, 'demId'); end if;

  update public.person_records set
    first_name_en = n.first_name_en, last_name_en = n.last_name_en, middle_name_en = n.middle_name_en,
    first_name_bg = n.first_name_bg, last_name_bg = n.last_name_bg, middle_name_bg = n.middle_name_bg,
    chapter_id = n.chapter_id, member_type = n.member_type, di_status = n.di_status, advisor_status = n.advisor_status,
    positions = n.positions, email = n.email, phone = n.phone, address_line = n.address_line, city = n.city,
    postal_code = n.postal_code, country = n.country, birth_date = n.birth_date,
    birth_date_self_declared = n.birth_date_self_declared, dem_id = n.dem_id,
    -- an administrator who sets a real chapter or a birth date answers the question the person would be asked
    needs_chapter = case when n.chapter_id is distinct from o.chapter_id
                              and not exists (select 1 from public.registry_chapter_codes rc where rc.code = '066000' and rc.chapter_id = n.chapter_id)
                         then false else o.needs_chapter end,
    needs_birth_date_confirm = case when n.birth_date is distinct from o.birth_date then false else o.needs_birth_date_confirm end
   where id = o.id returning * into n;
  perform internal.audit_append('person.updated', 'person', o.id::text, n.chapter_id, null, 'peopleDb.audit.updated', '{}',
    pg_catalog.jsonb_build_object('fields', pg_catalog.to_jsonb(v_fields)), null, false, p_request_id);
  return internal.person_json(n);
end $$;


-- claim_json (20260101930080): adds confirmFields next to missingFields.
create or replace function internal.claim_json(p_uid uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  p public.person_records%rowtype;
  mp public.member_private%rowtype;
  c public.chapters%rowtype;
  v_missing jsonb := '[]'::jsonb;
  v_confirm jsonb := '[]'::jsonb;
begin
  select * into p from public.person_records x where x.claimed_user_id = p_uid;
  if not found then
    return pg_catalog.jsonb_build_object('person', null, 'missingFields', '[]'::jsonb, 'confirmFields', '[]'::jsonb, 'step', 'done');
  end if;
  select * into mp from public.member_private x where x.user_id = p_uid;
  select * into c from public.chapters x where x.id = p.chapter_id;
  if mp.birth_date is null then v_missing := v_missing || '"birthDate"'::jsonb; end if;
  if mp.phone is null then v_missing := v_missing || '"phone"'::jsonb; end if;
  if mp.address is null then v_missing := v_missing || '"address"'::jsonb; end if;
  if p.needs_chapter then v_confirm := v_confirm || '"chapter"'::jsonb; end if;
  if p.needs_birth_date_confirm then v_confirm := v_confirm || '"birthDate"'::jsonb; end if;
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
    'confirmFields', v_confirm,
    'step', p.claim_step);
end $$;


-- enrichment_list (20260101930060): adds personId, the person record claimed by that account (null when none).
create or replace function public.enrichment_list(p_query jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_chapter uuid := internal.try_uuid(p_query ->> 'chapterId');
  v_page int := greatest(coalesce(internal.try_int(p_query ->> 'page'), 1), 1);
  v_size int := least(greatest(coalesce(internal.try_int(p_query ->> 'pageSize'), 25), 1), 100);
  v_total int;
  v_items jsonb;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  if not app.can_anywhere('person.restricted.read') then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  select pg_catalog.count(*)::int into v_total
    from public.member_enrichment e join public.members m on m.user_id = e.user_id
   where v_chapter is null or m.chapter_id = v_chapter;
  select coalesce(pg_catalog.jsonb_agg(x.j order by x.name, x.user_id), '[]'::jsonb) into v_items
    from (
      select e.user_id, m.display_name_en as name,
             pg_catalog.jsonb_build_object(
               'userId', e.user_id,
               'personId', (select pr.id from public.person_records pr where pr.claimed_user_id = e.user_id),
               'displayName', internal.loc(m.display_name_en, m.display_name_bg),
               'chapterId', m.chapter_id,
               'chapterName', internal.loc(c.name_en, c.name_bg),
               'interestsText', e.interests_text,
               'studyWorkField', e.study_work_field,
               'skillsToDevelop', e.skills_to_develop,
               'preferredEventType', e.preferred_event_type,
               'socialMedia', e.social_media,
               'completedAt', case when e.completed_at is null then null else internal.iso(e.completed_at) end,
               'skippedAt', case when e.skipped_at is null then null else internal.iso(e.skipped_at) end) as j
        from public.member_enrichment e
        join public.members m on m.user_id = e.user_id
        join public.chapters c on c.id = m.chapter_id
       where v_chapter is null or m.chapter_id = v_chapter
       order by m.display_name_en, e.user_id
       limit v_size offset (v_page - 1) * v_size) x;
  perform internal.audit_append('enrichment.viewed', 'person', 'enrichment', v_chapter, null, 'peopleDb.audit.enrichmentViewed', '{}',
    pg_catalog.jsonb_build_object('count', pg_catalog.jsonb_array_length(v_items)), null, false);
  return pg_catalog.jsonb_build_object('items', v_items, 'total', v_total, 'page', v_page, 'pageSize', v_size);
end $$;


-- The chapters a person without a chapter may pick: the active real chapters, by id and name. Only while the question is open.
create function public.claim_chapter_options() returns jsonb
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
  if not exists (select 1 from public.person_records p where p.claimed_user_id = v_uid and p.needs_chapter) then
    return '[]'::jsonb;
  end if;
  return coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', c.id, 'name', internal.loc(c.name_en, c.name_bg)) order by c.name_en, c.id)
                     from public.chapters c where c.kind = 'chapter' and c.status = 'active'), '[]'::jsonb);
end $$;

-- Picks the chapter of the signed-in person whose record has none. Own record only; idempotent by request id.
create function public.claim_chapter_pick(p_chapter uuid, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  pr public.person_records%rowtype;
  v_replay boolean;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not exists (select 1 from public.members m where m.user_id = v_uid and m.status in ('pending', 'active')) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'person.chapter_picked');
  select * into pr from public.person_records x where x.claimed_user_id = v_uid for update;
  if not found then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if v_replay then
    return internal.claim_json(v_uid);
  end if;
  if not pr.needs_chapter then
    perform internal.raise_conflict('peopleDb.errors.nothingToConfirm');
  end if;
  if p_chapter is null or not exists (select 1 from public.chapters c where c.id = p_chapter and c.kind = 'chapter' and c.status = 'active') then
    perform internal.raise_validation('validation.selectOption', pg_catalog.jsonb_build_object('chapterId', 'invalid'));
  end if;
  update public.person_records set chapter_id = p_chapter, chapter_code = null, needs_chapter = false where id = pr.id;
  update public.members set chapter_id = p_chapter where user_id = v_uid;
  update public.signup_requests set chapter_id = p_chapter where user_id = v_uid;
  perform internal.audit_append('person.chapter_picked', 'member', v_uid::text, p_chapter, v_uid, 'peopleDb.audit.chapterPicked', '{}',
    pg_catalog.jsonb_build_object('chapterId', p_chapter), null, false, p_request_id);
  return internal.claim_json(v_uid);
end $$;

-- Confirms or corrects the birth date of the signed-in person whose record carries a ledger discrepancy. Own record
-- only; idempotent by request id. A date that makes an adult a minor is refused (an administrator handles it).
create function public.claim_birth_date_confirm(p_birth_date text, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  pr public.person_records%rowtype;
  mp public.member_private%rowtype;
  v_birth date := internal.try_date(p_birth_date);
  v_age int;
  v_replay boolean;
  v_changed boolean;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not exists (select 1 from public.members m where m.user_id = v_uid and m.status in ('pending', 'active')) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'person.birth_date_confirmed');
  select * into pr from public.person_records x where x.claimed_user_id = v_uid for update;
  if not found then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if v_replay then
    return internal.claim_json(v_uid);
  end if;
  if not pr.needs_birth_date_confirm then
    perform internal.raise_conflict('peopleDb.errors.nothingToConfirm');
  end if;
  if v_birth is null then
    perform internal.raise_validation('validation.invalidDate', pg_catalog.jsonb_build_object('birthDate', 'invalid'));
  end if;
  select * into mp from public.member_private x where x.user_id = v_uid for update;
  v_age := internal.age_on(v_birth, internal.sofia_date());
  if v_age is null or v_age < app.limit('MIN_AGE') or v_age > 110 then
    perform internal.raise_validation('signup.errors.tooYoung', pg_catalog.jsonb_build_object('birthDate', 'invalid'));
  end if;
  if v_age < app.limit('ADULT_AGE') and internal.age_on(mp.birth_date, internal.sofia_date()) >= app.limit('ADULT_AGE') then
    perform internal.raise_conflict('peopleDb.errors.birthDateNeedsAdmin');
  end if;
  v_changed := mp.birth_date is distinct from v_birth;
  if v_changed then
    update public.member_private set birth_date = v_birth where user_id = v_uid;
  end if;
  update public.person_records
     set birth_date = v_birth, birth_date_self_declared = true, needs_birth_date_confirm = false
   where id = pr.id;
  perform internal.audit_append('person.birth_date_confirmed', 'member', v_uid::text, pr.chapter_id, v_uid, 'peopleDb.audit.birthDateConfirmed', '{}',
    pg_catalog.jsonb_build_object('changed', v_changed), null, false, p_request_id);
  return internal.claim_json(v_uid);
end $$;

-- The children of a parent, pending parents included, with the consent flag. Never a birth date, a contact or a chapter.
-- A child is the account linked to the parent, or the account whose claim names this parent (minor_parent_of).
create function public.my_parent_children() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not exists (select 1 from public.members m where m.user_id = v_uid and m.member_type = 'parent' and m.status in ('pending', 'active')) then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
             'id', c.user_id,
             'displayName', internal.loc(c.display_name_en, c.display_name_bg),
             'parentConsent', case when internal.child_age(c.user_id) is null or internal.child_age(c.user_id) >= app.limit('PARENT_CONSENT_AGE') then 'not_needed'
                                   when internal.parent_consent_exists(c.user_id) then 'given'
                                   else 'needed' end) order by c.user_id)
      from public.members c
     where c.member_type <> 'parent' and c.status in ('pending', 'active')
       and (exists (select 1 from public.parent_child_links l where l.parent_id = v_uid and l.child_id = c.user_id and l.ended_at is null)
            or internal.minor_parent_of(c.user_id) = v_uid)), '[]'::jsonb);
end $$;

revoke all on function public.claim_chapter_options(), public.claim_chapter_pick(uuid, uuid), public.claim_birth_date_confirm(text, uuid),
  public.my_parent_children() from public, anon;
grant execute on function public.claim_chapter_options(), public.claim_chapter_pick(uuid, uuid), public.claim_birth_date_confirm(text, uuid),
  public.my_parent_children() to authenticated;
