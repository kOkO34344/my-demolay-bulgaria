-- Onboarding: the questionnaire (own answers only) and the audience insights for event planners.
-- The option lists and the per-type rules mirror INTERESTS, AVAILABILITY, HELP_OFFERS, AGE_BANDS and
-- ONBOARDING_QUESTIONS (apps/member/src/domain/types/onboarding.ts). onboarding_answers is not an
-- audited table (self data, low risk): no audit row, no request id; the RPCs are idempotent by nature.

create function internal.onboarding_interests() returns text[]
language sql immutable set search_path = '' as $$
  select array['leadership', 'public_speaking', 'service', 'education', 'ritual', 'sports', 'outdoors', 'social', 'arts', 'technology']
$$;
create function internal.onboarding_availability() returns text[]
language sql immutable set search_path = '' as $$
  select array['weekday_evenings', 'saturdays', 'sundays', 'school_holidays']
$$;
create function internal.onboarding_help_offers() returns text[]
language sql immutable set search_path = '' as $$
  select array['event_help', 'photography', 'mentoring', 'teaching', 'driving', 'fundraising']
$$;
-- The help offers a member type is asked about, in display order.
create function internal.onboarding_type_help(p_type text) returns text[]
language sql immutable set search_path = '' as $$
  select case p_type
    when 'active' then array['event_help', 'photography']
    when 'senior' then array['mentoring', 'teaching', 'event_help', 'photography']
    when 'advisor' then array['mentoring', 'teaching', 'driving', 'event_help', 'fundraising']
    else array['driving', 'event_help', 'fundraising', 'photography'] end
$$;

create function internal.onboarding_questions(p_type text) returns jsonb
language sql immutable set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'interests', case p_type
      when 'parent' then null
      when 'advisor' then pg_catalog.jsonb_build_object('required', false)
      else pg_catalog.jsonb_build_object('required', true) end,
    'availability', pg_catalog.jsonb_build_object('required', p_type <> 'parent'),
    'helpOffers', pg_catalog.to_jsonb(internal.onboarding_type_help(p_type)))
$$;

-- OnboardingStatus of one member: state, type, questions, own answers and the age band.
create function internal.onboarding_status_json(p_uid uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  m public.members%rowtype;
  oa public.onboarding_answers%rowtype;
  v_found boolean;
  v_birth date;
begin
  select * into m from public.members where user_id = p_uid;
  select * into oa from public.onboarding_answers where user_id = p_uid;
  v_found := found;
  select p.birth_date into v_birth from public.member_private p where p.user_id = p_uid;
  return pg_catalog.jsonb_build_object(
    'state', case when v_found and oa.completed_at is not null then 'completed'
                  when v_found and oa.skipped_at is not null then 'skipped' else 'not_started' end,
    'memberType', m.member_type,
    'questions', internal.onboarding_questions(m.member_type),
    'answers', pg_catalog.jsonb_build_object(
      'interests', pg_catalog.to_jsonb(case when v_found then oa.interests else '{}'::text[] end),
      'availability', pg_catalog.to_jsonb(case when v_found then oa.availability else '{}'::text[] end),
      'helpOffers', pg_catalog.to_jsonb(case when v_found then oa.help_offers else '{}'::text[] end)),
    'ageBand', internal.age_band(v_birth));
end $$;

-- Values of p_values in catalogue order, without duplicates (answers are stored normalised).
create function internal.onboarding_normalise(p_values text[], p_order text[]) returns text[]
language sql immutable set search_path = '' as $$
  select coalesce(pg_catalog.array_agg(o order by ord), '{}'::text[])
    from unnest(p_order) with ordinality t(o, ord) where o = any (coalesce(p_values, '{}'::text[]))
$$;

create function public.onboarding_mine() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  return internal.onboarding_status_json(v_uid);
end $$;

create function public.onboarding_submit(p_interests text[], p_availability text[], p_help_offers text[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_type text;
  v_questions jsonb;
  v_interests text[] := coalesce(p_interests, '{}'::text[]);
  v_availability text[] := coalesce(p_availability, '{}'::text[]);
  v_help text[] := coalesce(p_help_offers, '{}'::text[]);
  v_errors jsonb := '{}'::jsonb;
  v_first text;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  select m.member_type into v_type from public.members m where m.user_id = v_uid;
  v_questions := internal.onboarding_questions(v_type);

  -- interests: not asked of parents; otherwise known options, and at least one when required
  if v_questions -> 'interests' = 'null'::jsonb then
    if cardinality(v_interests) > 0 then
      v_errors := v_errors || '{"interests":"validation.invalid"}'::jsonb;
    end if;
  elsif not v_interests <@ internal.onboarding_interests() then
    v_errors := v_errors || '{"interests":"validation.invalid"}'::jsonb;
  elsif (v_questions #>> '{interests,required}')::boolean and cardinality(v_interests) = 0 then
    v_errors := v_errors || '{"interests":"onboarding.errors.pickOne"}'::jsonb;
  end if;
  if not v_availability <@ internal.onboarding_availability() then
    v_errors := v_errors || '{"availability":"validation.invalid"}'::jsonb;
  elsif (v_questions #>> '{availability,required}')::boolean and cardinality(v_availability) = 0 then
    v_errors := v_errors || '{"availability":"onboarding.errors.pickOne"}'::jsonb;
  end if;
  if not v_help <@ internal.onboarding_type_help(v_type) then
    v_errors := v_errors || '{"helpOffers":"validation.invalid"}'::jsonb;
  end if;
  if v_errors <> '{}'::jsonb then
    v_first := (select e.value #>> '{}' from pg_catalog.jsonb_each(v_errors) e order by e.key limit 1);
    perform internal.raise_validation(v_first, v_errors);
  end if;

  insert into public.onboarding_answers as oa (user_id, member_type, interests, availability, help_offers, completed_at)
  values (v_uid, v_type, internal.onboarding_normalise(v_interests, internal.onboarding_interests()),
          internal.onboarding_normalise(v_availability, internal.onboarding_availability()),
          internal.onboarding_normalise(v_help, internal.onboarding_help_offers()), internal.now())
  on conflict (user_id) do update
     set member_type = excluded.member_type, interests = excluded.interests, availability = excluded.availability,
         help_offers = excluded.help_offers, completed_at = excluded.completed_at;
  return internal.onboarding_status_json(v_uid);
end $$;

create function public.onboarding_skip() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_type text;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  select m.member_type into v_type from public.members m where m.user_id = v_uid;
  insert into public.onboarding_answers as oa (user_id, member_type, skipped_at) values (v_uid, v_type, internal.now())
  on conflict (user_id) do update set skipped_at = case when oa.completed_at is null then excluded.skipped_at else oa.skipped_at end;
  return internal.onboarding_status_json(v_uid);
end $$;

-- ---------------------------------------------------------------------------------------------
-- Audience insights: totals for planners, never individual answers. k = app.limit('INSIGHTS_MIN_GROUP')
-- (a missing key raises, so suppression fails closed). Population = active non-parents; help offers
-- also count parents. The suppression itself is internal.suppress_insights.
-- ---------------------------------------------------------------------------------------------
create function public.onboarding_insights(p_chapter_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_k int := app.limit('INSIGHTS_MIN_GROUP');
  v_chapters uuid[];
  v_raw jsonb;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  if p_chapter_id is null then
    if not app.can_anywhere('event.create') then
      perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
    end if;
    v_chapters := app.chapters_for('event.create');
  else
    if not exists (select 1 from public.chapters c where c.id = p_chapter_id) then
      perform internal.raise_not_found('dbCore.errors.notFound');
    end if;
    if not app.can_obj('event.create', p_chapter_id) then
      perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
    end if;
    v_chapters := array[p_chapter_id];
  end if;

  select pg_catalog.jsonb_build_object(
    'members', (select count(*) from public.members m
                 where m.status = 'active' and m.member_type <> 'parent' and m.chapter_id = any (v_chapters)),
    'respondents', (select count(*) from public.members m join public.onboarding_answers oa on oa.user_id = m.user_id
                     where m.status = 'active' and m.member_type <> 'parent' and m.chapter_id = any (v_chapters) and oa.completed_at is not null),
    'interests', (select pg_catalog.jsonb_object_agg(o, (select count(*) from public.members m join public.onboarding_answers oa on oa.user_id = m.user_id
                     where m.status = 'active' and m.member_type <> 'parent' and m.chapter_id = any (v_chapters)
                       and oa.completed_at is not null and o = any (oa.interests)))
                    from unnest(internal.onboarding_interests()) o),
    'availability', (select pg_catalog.jsonb_object_agg(o, (select count(*) from public.members m join public.onboarding_answers oa on oa.user_id = m.user_id
                     where m.status = 'active' and m.member_type <> 'parent' and m.chapter_id = any (v_chapters)
                       and oa.completed_at is not null and o = any (oa.availability)))
                    from unnest(internal.onboarding_availability()) o),
    'ageBands', (select pg_catalog.jsonb_object_agg(b, (select count(*) from public.members m join public.member_private mp on mp.user_id = m.user_id
                     where m.status = 'active' and m.member_type <> 'parent' and m.chapter_id = any (v_chapters)
                       and internal.age_band(mp.birth_date) = b))
                  from unnest(array['14_17', '18_20', '21_29', '30_plus']) b),
    'helpOffers', (select pg_catalog.jsonb_object_agg(o, (select count(*) from public.members m join public.onboarding_answers oa on oa.user_id = m.user_id
                     where m.status = 'active' and m.chapter_id = any (v_chapters)
                       and oa.completed_at is not null and o = any (oa.help_offers)))
                    from unnest(internal.onboarding_help_offers()) o)) into v_raw;

  return pg_catalog.jsonb_build_object('chapterId', p_chapter_id)
      || internal.suppress_insights(v_raw, v_k)
      || pg_catalog.jsonb_build_object('minGroupSize', v_k);
end $$;

revoke all on function internal.onboarding_interests(), internal.onboarding_availability(), internal.onboarding_help_offers(),
  internal.onboarding_type_help(text), internal.onboarding_questions(text), internal.onboarding_status_json(uuid),
  internal.onboarding_normalise(text[], text[]) from public, anon, authenticated;
revoke all on function public.onboarding_mine(), public.onboarding_submit(text[], text[], text[]), public.onboarding_skip(),
  public.onboarding_insights(uuid) from public, anon;
grant execute on function public.onboarding_mine(), public.onboarding_submit(text[], text[], text[]), public.onboarding_skip(),
  public.onboarding_insights(uuid) to authenticated;
