-- Beta chapter questionnaire: the RPCs. Every error key is in the chapterQuestionnaire i18n fragment (bg and en).
-- Audit rows carry no free text (only the names of the fields that were filled), and the audited writes replay
-- by request id like the rest of the repo.

create function internal.chapter_questionnaire_answers_json(r public.chapter_questionnaire_responses) returns jsonb
language sql stable set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'meetingDay', r.meeting_day, 'meetingTime', r.meeting_time, 'meetingPlace', r.meeting_place,
    'meetingAddress', r.meeting_address, 'description', r.description, 'foundedYear', r.founded_year,
    'contactEmail', r.contact_email, 'plannedEvents', r.planned_events,
    'wrongEventIds', pg_catalog.to_jsonb(r.wrong_event_ids), 'eventsNote', r.events_note,
    'generalNote', r.general_note, 'mayContact', r.may_contact, 'updatedAt', internal.iso(r.updated_at))
$$;

-- The upcoming published events of a chapter, for the "is anything wrong" question and the review page.
create function internal.chapter_questionnaire_events_json(p_chapter uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
           'id', e.id, 'title', internal.loc(e.title_en, e.title_bg), 'startsAt', internal.iso(e.starts_at)) order by e.starts_at, e.id), '[]'::jsonb)
    from public.events e
   where e.chapter_id = p_chapter and e.scope = 'chapter' and e.status = 'published' and e.starts_at >= internal.now()
$$;

-- What the signed-in person sees: the switch, their chapter with what the app knows, their answers, the events.
create function internal.chapter_questionnaire_mine_json(p_uid uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_chapter uuid;
  v_json jsonb;
  r public.chapter_questionnaire_responses%rowtype;
  v_found boolean := false;
begin
  select m.chapter_id into v_chapter from public.members m where m.user_id = p_uid;
  if v_chapter is null then
    return pg_catalog.jsonb_build_object('enabled', internal.chapter_questionnaire_on(), 'chapterId', null, 'chapter', null,
      'answered', false, 'answers', null, 'upcomingEvents', '[]'::jsonb);
  end if;
  v_json := internal.chapter_json(v_chapter, p_uid);
  select * into r from public.chapter_questionnaire_responses x where x.user_id = p_uid and x.chapter_id = v_chapter;
  v_found := found;
  return pg_catalog.jsonb_build_object(
    'enabled', internal.chapter_questionnaire_on(),
    'chapterId', v_chapter,
    'chapter', pg_catalog.jsonb_build_object(
      'name', v_json -> 'name',
      'schedule', v_json #> '{meeting,schedule}', 'venue', v_json #> '{meeting,venue}', 'address', v_json #> '{meeting,address}',
      'description', v_json -> 'description',
      'foundedYear', case when v_json ->> 'foundedAt' is null then null else pg_catalog.left(v_json ->> 'foundedAt', 4)::int end),
    'answered', v_found,
    'answers', case when v_found then internal.chapter_questionnaire_answers_json(r) else null end,
    'upcomingEvents', case when app.can_in_chapter('event.read', v_chapter) then internal.chapter_questionnaire_events_json(v_chapter) else '[]'::jsonb end);
end $$;

create function public.chapter_questionnaire_mine() returns jsonb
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
  return internal.chapter_questionnaire_mine_json(v_uid);
end $$;

-- Trimmed text, null when empty; an error when it is longer than p_max or not a string.
create function internal.cq_text(p_input jsonb, p_key text, p_max int) returns text
language plpgsql immutable set search_path = '' as $$
declare
  v text;
begin
  if not p_input ? p_key or pg_catalog.jsonb_typeof(p_input -> p_key) = 'null' then
    return null;
  end if;
  if pg_catalog.jsonb_typeof(p_input -> p_key) <> 'string' then
    perform internal.raise_validation('validation.invalid', pg_catalog.jsonb_build_object(p_key, 'invalid'));
  end if;
  v := nullif(pg_catalog.btrim(p_input ->> p_key), '');
  if v is not null and pg_catalog.char_length(v) > p_max then
    perform internal.raise_validation('validation.tooLong', pg_catalog.jsonb_build_object(p_key, pg_catalog.jsonb_build_object('count', p_max)));
  end if;
  return v;
end $$;

create function public.chapter_questionnaire_save(p_input jsonb, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_chapter uuid;
  v_replay boolean;
  v_key text;
  v_day text;
  v_time text;
  v_place text;
  v_address text;
  v_desc text;
  v_year int;
  v_email text;
  v_events_note text;
  v_general text;
  v_contact boolean;
  v_planned jsonb := '[]'::jsonb;
  v_item jsonb;
  v_title text;
  v_ev_place text;
  v_date date;
  v_wrong uuid[] := '{}';
  v_id text;
  v_fields text[] := '{}';
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  if not internal.chapter_questionnaire_on() then
    perform internal.raise_conflict('chapterQuestionnaire.errors.disabled');
  end if;
  select m.chapter_id into v_chapter from public.members m where m.user_id = v_uid;
  if v_chapter is null then
    perform internal.raise_conflict('chapterQuestionnaire.errors.noChapter');
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'chapter_questionnaire.saved');

  if p_input is null or pg_catalog.jsonb_typeof(p_input) <> 'object' then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('input', 'object'));
  end if;
  for v_key in select k from pg_catalog.jsonb_object_keys(p_input) k loop
    if v_key not in ('meetingDay', 'meetingTime', 'meetingPlace', 'meetingAddress', 'description', 'foundedYear', 'contactEmail',
                     'plannedEvents', 'wrongEventIds', 'eventsNote', 'generalNote', 'mayContact') then
      perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object(v_key, 'notEditable'));
    end if;
  end loop;

  v_day := internal.cq_text(p_input, 'meetingDay', 20);
  if v_day is not null and v_day not in ('monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday') then
    perform internal.raise_validation('validation.invalid', pg_catalog.jsonb_build_object('meetingDay', 'invalid'));
  end if;
  v_time := internal.cq_text(p_input, 'meetingTime', 5);
  if v_time is not null and v_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    perform internal.raise_validation('validation.invalidFormat', pg_catalog.jsonb_build_object('meetingTime', 'invalid'));
  end if;
  v_place := internal.cq_text(p_input, 'meetingPlace', 200);
  v_address := internal.cq_text(p_input, 'meetingAddress', 300);
  v_desc := internal.cq_text(p_input, 'description', 1000);
  v_email := internal.cq_text(p_input, 'contactEmail', 254);
  if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$' then
    perform internal.raise_validation('validation.invalidEmail', pg_catalog.jsonb_build_object('contactEmail', 'invalid'));
  end if;
  v_events_note := internal.cq_text(p_input, 'eventsNote', 1000);
  v_general := internal.cq_text(p_input, 'generalNote', 2000);
  if p_input ? 'foundedYear' and pg_catalog.jsonb_typeof(p_input -> 'foundedYear') <> 'null' then
    if pg_catalog.jsonb_typeof(p_input -> 'foundedYear') <> 'number' or (p_input ->> 'foundedYear') !~ '^[0-9]{4}$'
       or (p_input ->> 'foundedYear')::int not between 1919 and (select pg_catalog.date_part('year', internal.sofia_date())::int) then
      perform internal.raise_validation('validation.invalid', pg_catalog.jsonb_build_object('foundedYear', 'invalid'));
    end if;
    v_year := (p_input ->> 'foundedYear')::int;
  end if;
  if p_input ? 'mayContact' and pg_catalog.jsonb_typeof(p_input -> 'mayContact') <> 'null' then
    if pg_catalog.jsonb_typeof(p_input -> 'mayContact') <> 'boolean' then
      perform internal.raise_validation('validation.invalid', pg_catalog.jsonb_build_object('mayContact', 'invalid'));
    end if;
    v_contact := (p_input ->> 'mayContact')::boolean;
  end if;

  if p_input ? 'plannedEvents' and pg_catalog.jsonb_typeof(p_input -> 'plannedEvents') <> 'null' then
    if pg_catalog.jsonb_typeof(p_input -> 'plannedEvents') <> 'array' or pg_catalog.jsonb_array_length(p_input -> 'plannedEvents') > 10 then
      perform internal.raise_validation('validation.invalid', pg_catalog.jsonb_build_object('plannedEvents', 'invalid'));
    end if;
    for v_item in select e from pg_catalog.jsonb_array_elements(p_input -> 'plannedEvents') e loop
      if pg_catalog.jsonb_typeof(v_item) <> 'object' then
        perform internal.raise_validation('validation.invalid', pg_catalog.jsonb_build_object('plannedEvents', 'invalid'));
      end if;
      for v_key in select k from pg_catalog.jsonb_object_keys(v_item) k loop
        if v_key not in ('date', 'title', 'place') then
          perform internal.raise_validation('validation.invalid', pg_catalog.jsonb_build_object('plannedEvents', 'invalid'));
        end if;
      end loop;
      v_title := internal.cq_text(v_item, 'title', 160);
      v_ev_place := internal.cq_text(v_item, 'place', 200);
      v_date := null;
      if internal.cq_text(v_item, 'date', 10) is not null then
        v_date := internal.try_date(v_item ->> 'date');
        if v_date is null then
          perform internal.raise_validation('validation.invalidDate', pg_catalog.jsonb_build_object('plannedEvents', 'invalid'));
        end if;
      end if;
      -- an entirely empty row is dropped; a row needs a title
      if v_title is null and v_ev_place is null and v_date is null then
        continue;
      end if;
      if v_title is null then
        perform internal.raise_validation('validation.required', pg_catalog.jsonb_build_object('plannedEvents', 'required'));
      end if;
      v_planned := v_planned || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('date', v_date, 'title', v_title, 'place', v_ev_place));
    end loop;
  end if;

  if p_input ? 'wrongEventIds' and pg_catalog.jsonb_typeof(p_input -> 'wrongEventIds') <> 'null' then
    if pg_catalog.jsonb_typeof(p_input -> 'wrongEventIds') <> 'array' or pg_catalog.jsonb_array_length(p_input -> 'wrongEventIds') > 20 then
      perform internal.raise_validation('validation.invalid', pg_catalog.jsonb_build_object('wrongEventIds', 'invalid'));
    end if;
    for v_id in select e #>> '{}' from pg_catalog.jsonb_array_elements(p_input -> 'wrongEventIds') e loop
      if v_id is null or v_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         or not exists (select 1 from public.events ev where ev.id = v_id::uuid and ev.chapter_id = v_chapter and ev.status = 'published') then
        perform internal.raise_validation('validation.invalid', pg_catalog.jsonb_build_object('wrongEventIds', 'invalid'));
      end if;
      if not v_id::uuid = any (v_wrong) then
        v_wrong := pg_catalog.array_append(v_wrong, v_id::uuid);
      end if;
    end loop;
  end if;

  if not v_replay then
    insert into public.chapter_questionnaire_responses as r (user_id, chapter_id, meeting_day, meeting_time, meeting_place, meeting_address,
        description, founded_year, contact_email, planned_events, wrong_event_ids, events_note, general_note, may_contact)
    values (v_uid, v_chapter, v_day, v_time, v_place, v_address, v_desc, v_year, v_email, v_planned, v_wrong, v_events_note, v_general, v_contact)
    on conflict (user_id, chapter_id) do update
       set meeting_day = excluded.meeting_day, meeting_time = excluded.meeting_time, meeting_place = excluded.meeting_place,
           meeting_address = excluded.meeting_address, description = excluded.description, founded_year = excluded.founded_year,
           contact_email = excluded.contact_email, planned_events = excluded.planned_events, wrong_event_ids = excluded.wrong_event_ids,
           events_note = excluded.events_note, general_note = excluded.general_note, may_contact = excluded.may_contact;
    select coalesce(pg_catalog.array_agg(f order by f), '{}') into v_fields from (values
        ('meetingDay', v_day is not null), ('meetingTime', v_time is not null), ('meetingPlace', v_place is not null),
        ('meetingAddress', v_address is not null), ('description', v_desc is not null), ('foundedYear', v_year is not null),
        ('contactEmail', v_email is not null), ('plannedEvents', pg_catalog.jsonb_array_length(v_planned) > 0),
        ('wrongEventIds', cardinality(v_wrong) > 0), ('eventsNote', v_events_note is not null),
        ('generalNote', v_general is not null), ('mayContact', v_contact is not null)) t(f, filled) where filled;
    perform internal.audit_append('chapter_questionnaire.saved', 'chapter', v_chapter::text, v_chapter, v_uid,
      'chapterQuestionnaire.audit.saved', '{}', pg_catalog.jsonb_build_object('fields', pg_catalog.to_jsonb(v_fields)), null, false, p_request_id);
  end if;
  return internal.chapter_questionnaire_mine_json(v_uid);
end $$;

-- ---------------------------------------------------------------------------------------------
-- Administrator side (system.manage)
-- ---------------------------------------------------------------------------------------------
create function internal.cq_require_admin() returns uuid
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
  if not app.can_anywhere('system.manage') then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  return v_uid;
end $$;

create function public.chapter_questionnaire_overview() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform internal.cq_require_admin();
  return pg_catalog.jsonb_build_object(
    'enabled', internal.chapter_questionnaire_on(),
    'items', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
               'chapterId', c.id, 'name', internal.loc(c.name_en, c.name_bg), 'answerCount', coalesce(a.n, 0),
               'lastAnswerAt', internal.iso(a.last_at), 'reviewedAt', internal.iso(rv.reviewed_at),
               'needsReview', coalesce(a.n, 0) > 0 and (rv.reviewed_at is null or a.last_at > rv.reviewed_at))
             order by c.name_en, c.id)
        from public.chapters c
        left join (select x.chapter_id, count(*)::int as n, max(x.updated_at) as last_at
                     from public.chapter_questionnaire_responses x group by x.chapter_id) a on a.chapter_id = c.id
        left join public.chapter_questionnaire_reviews rv on rv.chapter_id = c.id), '[]'::jsonb));
end $$;

create function public.chapter_questionnaire_review_get(p_chapter_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := internal.cq_require_admin();
  v_chapter jsonb;
  v_reviewed timestamptz;
begin
  v_chapter := internal.chapter_json(p_chapter_id, v_uid);
  if v_chapter is null then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  select rv.reviewed_at into v_reviewed from public.chapter_questionnaire_reviews rv where rv.chapter_id = p_chapter_id;
  return pg_catalog.jsonb_build_object(
    'chapterId', p_chapter_id,
    'chapter', v_chapter,
    'reviewedAt', internal.iso(v_reviewed),
    'upcomingEvents', internal.chapter_questionnaire_events_json(p_chapter_id),
    'answers', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
               'respondent', internal.loc(m.display_name_en, m.display_name_bg), 'memberType', m.member_type,
               'answers', internal.chapter_questionnaire_answers_json(r)) order by r.updated_at, r.user_id)
        from public.chapter_questionnaire_responses r join public.members m on m.user_id = r.user_id
       where r.chapter_id = p_chapter_id), '[]'::jsonb));
end $$;

create function public.chapter_questionnaire_mark_reviewed(p_chapter_id uuid, p_reviewed boolean default true, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := internal.cq_require_admin();
  v_replay boolean;
  v_at timestamptz;
begin
  v_replay := internal.audit_replay(v_uid, p_request_id, 'chapter_questionnaire.reviewed');
  if not exists (select 1 from public.chapters c where c.id = p_chapter_id) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if not v_replay then
    if coalesce(p_reviewed, true) then
      insert into public.chapter_questionnaire_reviews (chapter_id, reviewed_at, reviewed_by) values (p_chapter_id, internal.now(), v_uid)
      on conflict (chapter_id) do update set reviewed_at = excluded.reviewed_at, reviewed_by = excluded.reviewed_by;
    else
      delete from public.chapter_questionnaire_reviews where chapter_id = p_chapter_id;
    end if;
    perform internal.audit_append('chapter_questionnaire.reviewed', 'chapter', p_chapter_id::text, p_chapter_id, null,
      'chapterQuestionnaire.audit.reviewed', '{}', pg_catalog.jsonb_build_object('reviewed', coalesce(p_reviewed, true)), null, false, p_request_id);
  end if;
  select rv.reviewed_at into v_at from public.chapter_questionnaire_reviews rv where rv.chapter_id = p_chapter_id;
  return pg_catalog.jsonb_build_object('chapterId', p_chapter_id, 'reviewedAt', internal.iso(v_at));
end $$;

create function public.chapter_questionnaire_set_enabled(p_enabled boolean, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := internal.cq_require_admin();
  v_replay boolean;
begin
  v_replay := internal.audit_replay(v_uid, p_request_id, 'chapter_questionnaire.switched');
  if p_enabled is null then
    perform internal.raise_validation('validation.required', pg_catalog.jsonb_build_object('enabled', 'required'));
  end if;
  if not v_replay then
    insert into internal.settings (key, value) values ('chapter_questionnaire', case when p_enabled then 'on' else 'off' end)
    on conflict (key) do update set value = excluded.value;
    perform internal.audit_append('chapter_questionnaire.switched', 'setting', 'chapter_questionnaire', null, null,
      'chapterQuestionnaire.audit.switched', '{}', pg_catalog.jsonb_build_object('enabled', p_enabled), null, false, p_request_id);
  end if;
  return pg_catalog.jsonb_build_object('enabled', internal.chapter_questionnaire_on());
end $$;

revoke all on function internal.chapter_questionnaire_answers_json(public.chapter_questionnaire_responses), internal.chapter_questionnaire_events_json(uuid),
  internal.chapter_questionnaire_mine_json(uuid), internal.cq_text(jsonb, text, int), internal.cq_require_admin() from public, anon, authenticated;
revoke all on function public.chapter_questionnaire_mine(), public.chapter_questionnaire_save(jsonb, uuid), public.chapter_questionnaire_overview(),
  public.chapter_questionnaire_review_get(uuid), public.chapter_questionnaire_mark_reviewed(uuid, boolean, uuid),
  public.chapter_questionnaire_set_enabled(boolean, uuid) from public, anon;
grant execute on function public.chapter_questionnaire_mine(), public.chapter_questionnaire_save(jsonb, uuid), public.chapter_questionnaire_overview(),
  public.chapter_questionnaire_review_get(uuid), public.chapter_questionnaire_mark_reviewed(uuid, boolean, uuid),
  public.chapter_questionnaire_set_enabled(boolean, uuid) to authenticated;
