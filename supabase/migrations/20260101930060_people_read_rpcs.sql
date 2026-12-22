-- Read RPCs of the people registry (M2d.1). Every function is a definer with an explicit gate and an exact-key
-- jsonb builder; no table of this band is readable directly.
--   people_list           person.read (national)     no contact, birth date or restricted data; not audited
--   person_get            person.read (national)     core record with contacts; audited person.viewed
--   person_restricted_get person.restricted.read     special-category data; audited person.restricted_viewed
--   enrichment_list       person.restricted.read     enrichment answers; audited enrichment.viewed (count only)
--   chapter_people_list   person.chapter.read        the people of one's own chapter (name, claim state, phone of
--                                                    people without an account); audited person.chapter_listed

-- The core record of a person (contacts for a claimed person come from the member's own private row).
create function internal.person_json(p public.person_records) returns jsonb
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
    'createdAt', internal.iso(p.created_at),
    'updatedAt', internal.iso(p.updated_at));
end $$;

create function public.people_list(p_query jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_q text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_query ->> 'query', '')));
  v_chapter uuid := internal.try_uuid(p_query ->> 'chapterId');
  v_type text := nullif(p_query ->> 'memberType', '');
  v_status text := nullif(p_query ->> 'status', '');
  v_cstate text := nullif(p_query ->> 'claimState', '');
  v_wave int := internal.try_int(p_query ->> 'wave');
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
  if not app.can_anywhere('person.read') then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if v_cstate is not null and v_cstate not in ('unclaimed', 'invited', 'claimed', 'minor_waiting', 'lost') then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('claimState', 'invalid'));
  end if;
  if v_type is not null and v_type not in ('active', 'senior', 'advisor') then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('memberType', 'invalid'));
  end if;

  select pg_catalog.count(*)::int into v_total
    from public.person_records p
   where (v_chapter is null or p.chapter_id = v_chapter)
     and (v_type is null or p.member_type = v_type)
     and (v_wave is null or (v_wave = 0 and p.rollout_wave is null) or p.rollout_wave = v_wave)
     and (v_q = '' or pg_catalog.strpos(pg_catalog.lower(p.first_name_en || ' ' || p.last_name_en
                                              || ' ' || coalesce(p.first_name_bg, '') || ' ' || coalesce(p.last_name_bg, '')
                                              || ' ' || coalesce(p.middle_name_en, '') || ' ' || coalesce(p.middle_name_bg, '')
                                              || ' ' || coalesce(p.dem_id, '')), v_q) > 0)
     and (v_cstate is null or internal.person_claim_state(p) = v_cstate)
     and (v_status is null or internal.person_effective_status(p) = v_status);

  select coalesce(pg_catalog.jsonb_agg(x.j order by x.last_name_en, x.first_name_en, x.id), '[]'::jsonb) into v_items
    from (
      select p.id, p.last_name_en, p.first_name_en,
             pg_catalog.jsonb_build_object(
               'id', p.id,
               'demId', p.dem_id,
               'displayName', internal.person_display(p),
               'memberType', p.member_type,
               'chapterId', p.chapter_id,
               'chapterKind', c.kind,
               'diStatus', p.di_status,
               'claimState', internal.person_claim_state(p),
               'wave', p.rollout_wave,
               'hasEmail', coalesce((select mp.email is not null from public.member_private mp where mp.user_id = p.claimed_user_id), p.email is not null),
               'hasPhone', coalesce((select mp.phone is not null from public.member_private mp where mp.user_id = p.claimed_user_id), p.phone is not null),
               'hasBirthDate', internal.person_birth_date(p) is not null,
               'isMinor', coalesce(internal.person_age(p) < app.limit('ADULT_AGE'), false),
               'ageBand', internal.age_band_of(internal.person_age(p))) as j
        from public.person_records p
        join public.chapters c on c.id = p.chapter_id
       where (v_chapter is null or p.chapter_id = v_chapter)
         and (v_type is null or p.member_type = v_type)
         and (v_wave is null or (v_wave = 0 and p.rollout_wave is null) or p.rollout_wave = v_wave)
         and (v_q = '' or pg_catalog.strpos(pg_catalog.lower(p.first_name_en || ' ' || p.last_name_en
                                                  || ' ' || coalesce(p.first_name_bg, '') || ' ' || coalesce(p.last_name_bg, '')
                                                  || ' ' || coalesce(p.middle_name_en, '') || ' ' || coalesce(p.middle_name_bg, '')
                                                  || ' ' || coalesce(p.dem_id, '')), v_q) > 0)
         and (v_cstate is null or internal.person_claim_state(p) = v_cstate)
         and (v_status is null or internal.person_effective_status(p) = v_status)
       order by p.last_name_en, p.first_name_en, p.id
       limit v_size offset (v_page - 1) * v_size) x;
  return pg_catalog.jsonb_build_object('items', v_items, 'total', v_total, 'page', v_page, 'pageSize', v_size);
end $$;

create function public.person_get(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  p public.person_records%rowtype;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  if not app.can_anywhere('person.read') then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  select * into p from public.person_records x where x.id = p_id;
  if not found then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  perform internal.audit_append('person.viewed', 'person', p.id::text, p.chapter_id, null, 'peopleDb.audit.viewed', '{}', '{}', null, false);
  return internal.person_json(p);
end $$;

create function public.person_restricted_get(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  p public.person_records%rowtype;
  r public.person_restricted%rowtype;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  if not app.can_anywhere('person.read') then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if not app.can_anywhere('person.restricted.read') then
    perform internal.raise_forbidden('peopleDb.errors.restrictedForbidden', 'permission_denied');
  end if;
  select * into p from public.person_records x where x.id = p_id;
  if not found then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  select * into r from public.person_restricted x where x.person_id = p_id;
  perform internal.audit_append('person.restricted_viewed', 'person', p.id::text, p.chapter_id, null,
    'peopleDb.audit.restrictedViewed', '{}', '{}', null, false);
  return pg_catalog.jsonb_build_object(
    'id', p.id,
    'beliefAnswer', r.belief_answer,
    'isMason', r.is_mason,
    'sponsorNames', pg_catalog.to_jsonb(coalesce(r.sponsor_names, '{}'::text[])),
    'sponsorLodge', r.sponsor_lodge,
    'sponsorLodgeTown', r.sponsor_lodge_town,
    'parent1Name', r.parent1_name,
    'parent1Status', r.parent1_status,
    'parent2Name', r.parent2_name,
    'parent2Status', r.parent2_status,
    'employerName', r.employer_name,
    'jobTitle', r.job_title,
    'employerCity', r.employer_city,
    'spouseName', r.spouse_name,
    'spouseJob', r.spouse_job,
    'children', coalesce(r.children, '[]'::jsonb),
    'degreeDates', coalesce(r.degree_dates, '[]'::jsonb),
    'awards', coalesce(r.awards, '[]'::jsonb),
    'advisoryCouncilHistory', coalesce(r.advisory_council_history, '[]'::jsonb),
    'diHistory', coalesce(r.di_history, '[]'::jsonb),
    'lccCourses', coalesce(r.lcc_courses, '[]'::jsonb),
    'diSessions', coalesce(r.di_sessions, '[]'::jsonb),
    'socialNetworks', coalesce(r.social_networks, '[]'::jsonb),
    'ledgerImport', coalesce(r.ledger_import, '{}'::jsonb),
    'extraColumns', coalesce(r.extra_columns, '{}'::jsonb));
end $$;

create function public.enrichment_list(p_query jsonb default '{}') returns jsonb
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

create function public.chapter_people_list(p_chapter uuid, p_query jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_page int := greatest(coalesce(internal.try_int(p_query ->> 'page'), 1), 1);
  v_size int := least(greatest(coalesce(internal.try_int(p_query ->> 'pageSize'), 50), 1), 200);
  v_total int;
  v_items jsonb;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  if p_chapter is null or not app.can_in_chapter('person.chapter.read', p_chapter) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  select pg_catalog.count(*)::int into v_total from public.person_records p where p.chapter_id = p_chapter;
  select coalesce(pg_catalog.jsonb_agg(x.j order by x.last_name_en, x.first_name_en, x.id), '[]'::jsonb) into v_items
    from (
      select p.id, p.last_name_en, p.first_name_en,
             pg_catalog.jsonb_build_object(
               'id', p.id,
               'demId', p.dem_id,
               'displayName', internal.person_display(p),
               'memberType', p.member_type,
               'claimState', internal.person_claim_state(p),
               'phone', case when internal.person_claim_state(p) in ('unclaimed', 'invited', 'lost') then p.phone else null end,
               'hasEmail', coalesce((select mp.email is not null from public.member_private mp where mp.user_id = p.claimed_user_id), p.email is not null)) as j
        from public.person_records p
       where p.chapter_id = p_chapter
       order by p.last_name_en, p.first_name_en, p.id
       limit v_size offset (v_page - 1) * v_size) x;
  perform internal.audit_append('person.chapter_listed', 'chapter', p_chapter::text, p_chapter, null, 'peopleDb.audit.chapterListed', '{}',
    pg_catalog.jsonb_build_object('count', pg_catalog.jsonb_array_length(v_items)), null, false);
  return pg_catalog.jsonb_build_object('items', v_items, 'total', v_total, 'page', v_page, 'pageSize', v_size);
end $$;

revoke all on function internal.person_json(public.person_records) from public, anon, authenticated;
revoke all on function public.people_list(jsonb), public.person_get(uuid), public.person_restricted_get(uuid),
  public.enrichment_list(jsonb), public.chapter_people_list(uuid, jsonb) from public, anon;
grant execute on function public.people_list(jsonb), public.person_get(uuid), public.person_restricted_get(uuid),
  public.enrichment_list(jsonb), public.chapter_people_list(uuid, jsonb) to authenticated;
