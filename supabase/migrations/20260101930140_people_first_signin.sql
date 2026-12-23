-- First sign-in questions, inactive accounts and the at-large rule (M2d owner amendments of 23 December 2026, band 93).
--  * person_records.needs_chapter / needs_birth_date_confirm: asked at the first sign-in (a ledger-created person whose
--    town does not resolve; a birth date that differs between eScribe and the dues ledger). A person with no chapter
--    waits in the hidden national holding chapter (code 066000, kind national_staff): it has no content and no
--    officers, so the account sees nothing chapter-scoped until a chapter is picked.
--  * A chapter of kind at_large holds advisors only: import (clear abort), person_update, and a trigger on
--    person_records and members.
--  * service_person_import carries the two flags; a person without a chapter is allowed when core.needsChapter is true.

alter table public.person_records
  add column needs_chapter boolean not null default false,
  add column needs_birth_date_confirm boolean not null default false;
comment on column public.person_records.needs_chapter is 'No chapter yet: the person sits in the hidden holding chapter and picks a chapter at the first sign-in.';
comment on column public.person_records.needs_birth_date_confirm is 'The birth date differs between eScribe and the dues ledger: the person confirms or corrects it at the first sign-in.';

insert into app.audit_actions (code) values ('person.chapter_picked'), ('person.birth_date_confirmed') on conflict do nothing;
select internal.register_require_audit('public.members', 'member', 'user_id',
  array['member.status_changed', 'member.profile_updated', 'member.phone_changed', 'member.email_changed',
        'member.consent_changed', 'account.signup_submitted', 'account.approved', 'account.rejected',
        'invitation.accepted', 'member.promoted_senior', 'person.chapter_picked']);
select internal.register_require_audit('public.member_private', 'member', 'user_id',
  array['account.signup_submitted', 'account.approved', 'account.rejected', 'member.phone_changed', 'member.email_changed',
        'person.birth_date_supplied', 'member.profile_updated', 'person.birth_date_confirmed']);

-- At large: advisors only ---------------------------------------------------------------------------------------------
create function internal.at_large_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.member_type <> 'advisor'
     and exists (select 1 from public.chapters c where c.id = new.chapter_id and c.kind = 'at_large') then
    perform internal.raise_validation('peopleDb.errors.atLargeAdvisorsOnly', pg_catalog.jsonb_build_object('chapterId', new.chapter_id));
  end if;
  return new;
end $$;
revoke all on function internal.at_large_guard() from public, anon, authenticated;
create trigger person_records_at_large before insert or update of chapter_id, member_type on public.person_records
  for each row execute function internal.at_large_guard();
create trigger members_at_large before insert or update of chapter_id, member_type on public.members
  for each row execute function internal.at_large_guard();

-- Inactive people: the account opened at claim is suspended ------------------------------------------------------------
-- The registry status "Inactive" (case-insensitive) means the person may not add events or post. The existing member
-- status that blocks both is suspended. The account is opened and approved like any other; the moment it turns active
-- it is suspended with a status event and an audit row, so the history stays honest.
create function internal.inactive_claim_suspend() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.person_records p
              where p.claimed_user_id = new.user_id and pg_catalog.lower(pg_catalog.btrim(coalesce(p.di_status, ''))) = 'inactive') then
    update public.members set status = 'suspended', status_changed_at = internal.now(), status_changed_by = null where user_id = new.user_id;
    insert into public.member_status_events (user_id, from_status, to_status, reason, actor_id)
    values (new.user_id, 'active', 'suspended', 'inactive_in_registry', null);
    perform internal.audit_append('member.status_changed', 'member', new.user_id::text, new.chapter_id, new.user_id, 'messages.audit.memberStatusChanged',
      '{}', pg_catalog.jsonb_build_object('from', 'active', 'to', 'suspended', 'via', 'inactive_in_registry'), null, true);
  end if;
  return null;
end $$;
revoke all on function internal.inactive_claim_suspend() from public, anon, authenticated;
create trigger members_inactive_claim after update of status on public.members
  for each row when (old.status = 'pending' and new.status = 'active') execute function internal.inactive_claim_suspend();

-- service_person_import: the two flags, a person without a chapter, the at-large refusal.
create or replace function public.service_person_import(p jsonb, p_actor uuid, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_people jsonb;
  v_n int;
  v_i int;
  e jsonb;
  c jsonb;
  r jsonb;
  v_created int := 0;
  v_updated int := 0;
  v_unchanged int := 0;
  v_replay boolean;
  v_chapters uuid[] := '{}';
  v_chapter uuid;
  v_code text;
  v_row public.person_records%rowtype;
  v_claimed boolean;
  v_hash text;
  v_key text;
  v_dem text;
  v_type text;
  v_source text;
  v_email text;
  v_new_id uuid;
  v_holding uuid;
  v_needs_chapter boolean;
  v_needs_birth boolean;
  v_kind text;
begin
  if not internal.people_actor_ok(p_actor, 'system.manage') then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  v_replay := internal.audit_replay(p_actor, p_request_id, 'person.imported');
  v_people := p -> 'people';
  if p is null or pg_catalog.jsonb_typeof(p) <> 'object' or v_people is null or pg_catalog.jsonb_typeof(v_people) <> 'array' then
    perform internal.raise_validation('peopleDb.errors.invalidImport', pg_catalog.jsonb_build_object('field', 'people'));
  end if;
  v_n := pg_catalog.jsonb_array_length(v_people);
  if v_n < 1 or v_n > internal.people_const('IMPORT_MAX') then
    perform internal.raise_validation('peopleDb.errors.invalidImport', pg_catalog.jsonb_build_object('field', 'people', 'max', internal.people_const('IMPORT_MAX')));
  end if;

  -- Pass 1: validate every person and resolve every chapter code before any write.
  for v_i in 0 .. v_n - 1 loop
    e := v_people -> v_i;
    c := e -> 'core';
    if pg_catalog.jsonb_typeof(e) <> 'object' or pg_catalog.jsonb_typeof(c) <> 'object'
       or internal.people_text(c, 'importKey') is null or internal.people_text(c, 'firstNameEn') is null
       or internal.people_text(c, 'lastNameEn') is null or coalesce(c ->> 'memberType', '') not in ('active', 'senior', 'advisor')
       or coalesce(c ->> 'source', '') not in ('di_csv', 'ledger', 'manual')
       or coalesce(e ->> 'sourceHash', '') !~ '^[0-9a-f]{64}$'
       or (e ? 'restricted' and pg_catalog.jsonb_typeof(e -> 'restricted') not in ('object', 'null'))
       or (e ? 'extraColumns' and pg_catalog.jsonb_typeof(e -> 'extraColumns') not in ('object', 'null'))
       or (e ? 'ledger' and pg_catalog.jsonb_typeof(e -> 'ledger') not in ('object', 'null')) then
      perform internal.raise_validation('peopleDb.errors.invalidImport', pg_catalog.jsonb_build_object('index', v_i));
    end if;
    perform internal.people_date(c ->> 'majorityOn', v_i, 'majorityOn');
    perform internal.people_date(c ->> 'birthDate', v_i, 'birthDate');
    perform internal.people_array(c -> 'positions', v_i, 'positions', 20);
    v_code := pg_catalog.upper(internal.people_text(c, 'chapterCode'));
    v_needs_chapter := coalesce((c ->> 'needsChapter')::boolean, false);
    if v_code is null and v_needs_chapter then
      -- No chapter: the person waits in the hidden national holding chapter (code 066000) and picks a chapter at the
      -- first sign-in. Only a ledger-created person whose town did not resolve arrives like this.
      v_code := '066000';
    end if;
    select rc.chapter_id into v_chapter from public.registry_chapter_codes rc where rc.code = v_code;
    if v_chapter is null then
      perform internal.raise_validation('peopleDb.errors.unknownChapterCode', pg_catalog.jsonb_build_object('index', v_i));
    end if;
    select ch.kind into v_kind from public.chapters ch where ch.id = v_chapter;
    if v_kind = 'at_large' and c ->> 'memberType' <> 'advisor' then
      perform internal.raise_validation('peopleDb.errors.atLargeAdvisorsOnly', pg_catalog.jsonb_build_object('index', v_i));
    end if;
    v_chapters := pg_catalog.array_append(v_chapters, v_chapter);
  end loop;

  if v_replay then
    return pg_catalog.jsonb_build_object('created', 0, 'updated', 0, 'unchanged', v_n);
  end if;

  -- Pass 2: write.
  for v_i in 0 .. v_n - 1 loop
    e := v_people -> v_i;
    c := e -> 'core';
    r := coalesce(nullif(e -> 'restricted', 'null'::jsonb), '{}'::jsonb);
    v_chapter := v_chapters[v_i + 1];
    v_key := internal.people_text(c, 'importKey');
    v_hash := e ->> 'sourceHash';
    v_dem := pg_catalog.upper(internal.people_text(c, 'demId'));
    v_type := c ->> 'memberType';
    v_source := c ->> 'source';
    v_email := pg_catalog.lower(internal.people_text(c, 'email'));
    v_needs_chapter := coalesce((c ->> 'needsChapter')::boolean, false) and internal.people_text(c, 'chapterCode') is null;
    v_needs_birth := coalesce((c ->> 'needsBirthDateConfirm')::boolean, false);
    select rc.chapter_id into v_holding from public.registry_chapter_codes rc where rc.code = '066000';

    select * into v_row from public.person_records x where x.import_key = v_key for update;
    if not found then
      insert into public.person_records (dem_id, import_key, first_name_en, last_name_en, middle_name_en, first_name_bg, last_name_bg,
                                         middle_name_bg, member_type, di_status, advisor_status, chapter_id, chapter_code, majority_on,
                                         birth_date, email, phone, address_line, city, postal_code, country, positions, source,
                                         source_hash, ledger_matched, is_fictional, needs_chapter, needs_birth_date_confirm)
      values (v_dem, v_key, internal.people_text(c, 'firstNameEn'), internal.people_text(c, 'lastNameEn'), internal.people_text(c, 'middleNameEn'),
              internal.people_text(c, 'firstNameBg'), internal.people_text(c, 'lastNameBg'), internal.people_text(c, 'middleNameBg'),
              v_type, internal.people_text(c, 'diStatus'), internal.people_text(c, 'advisorStatus'), v_chapter,
              pg_catalog.upper(internal.people_text(c, 'chapterCode')), internal.people_date(c ->> 'majorityOn', v_i, 'majorityOn'),
              internal.people_date(c ->> 'birthDate', v_i, 'birthDate'), v_email, internal.people_text(c, 'phone'),
              internal.people_text(c, 'addressLine'), internal.people_text(c, 'city'), internal.people_text(c, 'postalCode'),
              internal.people_text(c, 'country'), internal.people_array(c -> 'positions', v_i, 'positions', 20), v_source, v_hash,
              coalesce((c ->> 'ledgerMatched')::boolean, false), coalesce((c ->> 'isFictional')::boolean, false), v_needs_chapter, v_needs_birth)
      returning id into v_new_id;
      v_created := v_created + 1;
      insert into public.person_restricted (person_id) values (v_new_id);
      v_row.id := v_new_id;
    elsif v_row.source_hash is not distinct from v_hash then
      v_unchanged := v_unchanged + 1;
      continue;
    else
      v_claimed := internal.person_claim_state(v_row) in ('claimed', 'minor_waiting');
      update public.person_records set
        dem_id = coalesce(v_dem, dem_id),
        first_name_en = case when v_claimed then first_name_en else internal.people_text(c, 'firstNameEn') end,
        last_name_en = case when v_claimed then last_name_en else internal.people_text(c, 'lastNameEn') end,
        middle_name_en = case when v_claimed then middle_name_en else internal.people_text(c, 'middleNameEn') end,
        first_name_bg = case when v_claimed then first_name_bg else coalesce(internal.people_text(c, 'firstNameBg'), first_name_bg) end,
        last_name_bg = case when v_claimed then last_name_bg else coalesce(internal.people_text(c, 'lastNameBg'), last_name_bg) end,
        middle_name_bg = case when v_claimed then middle_name_bg else coalesce(internal.people_text(c, 'middleNameBg'), middle_name_bg) end,
        member_type = v_type,
        di_status = internal.people_text(c, 'diStatus'),
        advisor_status = internal.people_text(c, 'advisorStatus'),
        -- A person who already has a real chapter (picked at sign-in or set by an administrator) keeps it when the
        -- file still has none.
        chapter_id = case when v_needs_chapter and chapter_id is distinct from v_holding then chapter_id else v_chapter end,
        chapter_code = case when v_needs_chapter and chapter_id is distinct from v_holding then chapter_code
                            else pg_catalog.upper(internal.people_text(c, 'chapterCode')) end,
        needs_chapter = case when v_needs_chapter and chapter_id is distinct from v_holding then false else v_needs_chapter end,
        needs_birth_date_confirm = case when v_claimed or birth_date_self_declared then needs_birth_date_confirm else v_needs_birth end,
        majority_on = coalesce(internal.people_date(c ->> 'majorityOn', v_i, 'majorityOn'), majority_on),
        birth_date = case when v_claimed or birth_date_self_declared then birth_date
                          else coalesce(internal.people_date(c ->> 'birthDate', v_i, 'birthDate'), birth_date) end,
        email = case when v_claimed then email else coalesce(v_email, email) end,
        phone = case when v_claimed then phone else coalesce(internal.people_text(c, 'phone'), phone) end,
        address_line = case when v_claimed then address_line else coalesce(internal.people_text(c, 'addressLine'), address_line) end,
        city = case when v_claimed then city else coalesce(internal.people_text(c, 'city'), city) end,
        postal_code = case when v_claimed then postal_code else coalesce(internal.people_text(c, 'postalCode'), postal_code) end,
        country = case when v_claimed then country else coalesce(internal.people_text(c, 'country'), country) end,
        positions = internal.people_array(c -> 'positions', v_i, 'positions', 20),
        source = v_source,
        source_hash = v_hash,
        ledger_matched = coalesce((c ->> 'ledgerMatched')::boolean, false),
        is_fictional = coalesce((c ->> 'isFictional')::boolean, false)
      where id = v_row.id;
      v_updated := v_updated + 1;
      insert into public.person_restricted (person_id) values (v_row.id) on conflict (person_id) do nothing;
    end if;

    update public.person_restricted set
      belief_answer = internal.people_text(r, 'beliefAnswer'),
      is_mason = (r ->> 'isMason')::boolean,
      sponsor_names = (select pg_catalog.array_agg(x) from pg_catalog.jsonb_array_elements_text(coalesce(nullif(r -> 'sponsorNames', 'null'::jsonb), '[]'::jsonb)) x),
      sponsor_lodge = internal.people_text(r, 'sponsorLodge'),
      sponsor_lodge_town = internal.people_text(r, 'sponsorLodgeTown'),
      parent1_name = internal.people_text(r, 'parent1Name'),
      parent1_status = internal.people_text(r, 'parent1Status'),
      parent2_name = internal.people_text(r, 'parent2Name'),
      parent2_status = internal.people_text(r, 'parent2Status'),
      employer_name = internal.people_text(r, 'employerName'),
      job_title = internal.people_text(r, 'jobTitle'),
      employer_city = internal.people_text(r, 'employerCity'),
      spouse_name = internal.people_text(r, 'spouseName'),
      spouse_job = internal.people_text(r, 'spouseJob'),
      children = internal.people_array(r -> 'children', v_i, 'children'),
      degree_dates = internal.people_array(r -> 'degreeDates', v_i, 'degreeDates'),
      awards = internal.people_array(r -> 'awards', v_i, 'awards'),
      advisory_council_history = internal.people_array(r -> 'advisoryCouncilHistory', v_i, 'advisoryCouncilHistory'),
      di_history = internal.people_array(r -> 'diHistory', v_i, 'diHistory'),
      lcc_courses = internal.people_array(r -> 'lccCourses', v_i, 'lccCourses'),
      di_sessions = internal.people_array(r -> 'diSessions', v_i, 'diSessions'),
      social_networks = internal.people_array(r -> 'socialNetworks', v_i, 'socialNetworks'),
      ledger_import = coalesce(nullif(e -> 'ledger', 'null'::jsonb), '{}'::jsonb),
      extra_columns = coalesce(nullif(e -> 'extraColumns', 'null'::jsonb), '{}'::jsonb)
    where person_id = v_row.id;
  end loop;

  -- A run that changes nothing leaves no audit row (a re-run of the script is idempotent, without noise).
  if v_created + v_updated > 0 then
    perform internal.audit_append('person.imported', 'person', coalesce(p_request_id::text, pg_catalog.gen_random_uuid()::text), null, null,
      'peopleDb.audit.imported', pg_catalog.jsonb_build_object('created', v_created, 'updated', v_updated, 'unchanged', v_unchanged),
      pg_catalog.jsonb_build_object('created', v_created, 'updated', v_updated, 'unchanged', v_unchanged),
      p_actor, false, p_request_id);
  end if;
  return pg_catalog.jsonb_build_object('created', v_created, 'updated', v_updated, 'unchanged', v_unchanged);
end $$;


revoke all on function public.service_person_import(jsonb, uuid, uuid) from public, anon, authenticated;
grant execute on function public.service_person_import(jsonb, uuid, uuid) to service_role;
