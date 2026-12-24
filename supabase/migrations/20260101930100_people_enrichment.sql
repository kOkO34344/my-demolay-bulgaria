-- Enrichment (M2d.1): the four questions after the confirmation (main interests and hobbies, the field to study or
-- work in, skills to develop, the event type liked most), each optional but 50 to 500 characters when given, and
-- optional social media accounts (visible to person.restricted.read holders only, through enrichment_list). Own
-- row only. Self-service data like the onboarding answers: no audit row. The questionnaire follows, unchanged.

create function internal.enrichment_json(p_uid uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'answered', e.user_id is not null and e.completed_at is not null,
    'interestsText', e.interests_text,
    'studyWorkField', e.study_work_field,
    'skillsToDevelop', e.skills_to_develop,
    'preferredEventType', e.preferred_event_type,
    'socialMedia', coalesce(e.social_media, '[]'::jsonb),
    'completedAt', case when e.completed_at is null then null else internal.iso(e.completed_at) end,
    'skippedAt', case when e.skipped_at is null then null else internal.iso(e.skipped_at) end)
  from (select 1) one
  left join public.member_enrichment e on e.user_id = p_uid
$$;

create function public.enrichment_mine() returns jsonb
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
  return internal.enrichment_json(v_uid);
end $$;

create function public.enrichment_submit(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_key text;
  v_field text;
  v_val text;
  v_answers text[] := array['interestsText', 'studyWorkField', 'skillsToDevelop', 'preferredEventType'];
  v_given int := 0;
  v_social jsonb := '[]'::jsonb;
  e jsonb;
  v_fict boolean;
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
    if v_key <> 'socialMedia' and not v_key = any (v_answers) then
      perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object(v_key, 'notEditable'));
    end if;
  end loop;
  foreach v_field in array v_answers loop
    if p ? v_field and pg_catalog.jsonb_typeof(p -> v_field) not in ('string', 'null') then
      perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object(v_field, 'string'));
    end if;
    v_val := internal.people_text(p, v_field);
    if v_val is not null then
      if pg_catalog.char_length(v_val) < 50 or pg_catalog.char_length(v_val) > 500 then
        perform internal.raise_validation('peopleDb.errors.enrichmentLength', pg_catalog.jsonb_build_object(v_field, pg_catalog.jsonb_build_object('min', 50, 'max', 500)));
      end if;
      v_given := v_given + 1;
    end if;
  end loop;
  if p ? 'socialMedia' and p -> 'socialMedia' <> 'null'::jsonb then
    if pg_catalog.jsonb_typeof(p -> 'socialMedia') <> 'array' or pg_catalog.jsonb_array_length(p -> 'socialMedia') > 6 then
      perform internal.raise_validation('peopleDb.errors.socialMedia', pg_catalog.jsonb_build_object('socialMedia', 'size'));
    end if;
    for e in select x from pg_catalog.jsonb_array_elements(p -> 'socialMedia') x loop
      if pg_catalog.jsonb_typeof(e) <> 'object' or internal.people_text(e, 'network') is null or internal.people_text(e, 'handle') is null
         or pg_catalog.char_length(internal.people_text(e, 'network')) > 120 or pg_catalog.char_length(internal.people_text(e, 'handle')) > 120 then
        perform internal.raise_validation('peopleDb.errors.socialMedia', pg_catalog.jsonb_build_object('socialMedia', 'invalid'));
      end if;
      v_social := v_social || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('network', internal.people_text(e, 'network'), 'handle', internal.people_text(e, 'handle')));
    end loop;
  end if;
  if v_given = 0 then
    perform internal.raise_validation('peopleDb.errors.enrichmentEmpty', pg_catalog.jsonb_build_object('answers', 'required'));
  end if;
  select m.is_fictional into v_fict from public.members m where m.user_id = v_uid;
  insert into public.member_enrichment (user_id, interests_text, study_work_field, skills_to_develop, preferred_event_type, social_media,
                                        completed_at, skipped_at, is_fictional)
  values (v_uid, internal.people_text(p, 'interestsText'), internal.people_text(p, 'studyWorkField'), internal.people_text(p, 'skillsToDevelop'),
          internal.people_text(p, 'preferredEventType'), v_social, internal.now(), null, coalesce(v_fict, false))
  on conflict (user_id) do update
     set interests_text = excluded.interests_text, study_work_field = excluded.study_work_field,
         skills_to_develop = excluded.skills_to_develop, preferred_event_type = excluded.preferred_event_type,
         social_media = excluded.social_media, completed_at = excluded.completed_at, skipped_at = null;
  update public.person_records set claim_step = internal.claim_next_step('enrichment') where claimed_user_id = v_uid and claim_step = 'enrichment';
  return internal.enrichment_json(v_uid);
end $$;

create function public.enrichment_skip() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_fict boolean;
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  select m.is_fictional into v_fict from public.members m where m.user_id = v_uid;
  insert into public.member_enrichment as e (user_id, skipped_at, is_fictional) values (v_uid, internal.now(), coalesce(v_fict, false))
  on conflict (user_id) do update set skipped_at = case when e.completed_at is null then excluded.skipped_at else e.skipped_at end;
  update public.person_records set claim_step = internal.claim_next_step('enrichment') where claimed_user_id = v_uid and claim_step = 'enrichment';
  return internal.enrichment_json(v_uid);
end $$;

revoke all on function internal.enrichment_json(uuid) from public, anon, authenticated;
revoke all on function public.enrichment_mine(), public.enrichment_submit(jsonb), public.enrichment_skip() from public, anon;
grant execute on function public.enrichment_mine(), public.enrichment_submit(jsonb), public.enrichment_skip() to authenticated;
