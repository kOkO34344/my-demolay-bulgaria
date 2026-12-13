-- Events helpers. Everything is search_path = ''. app.can_view_event_row is the one helper the client
-- role may execute (uid-less, takes row values); everything else lives in internal (definer code only).

-- The exact predicate of events_select_member for one row's values. Used by the definer read RPCs and
-- the storage policies to gate rows, so they can never disagree with the table policy.
create function app.can_view_event_row(p_status text, p_chapter_id uuid) returns boolean
language sql stable set search_path = '' as $$
  select (p_status <> 'draft' and (
              app.holds_all_chapters('event.read')
           or p_chapter_id = any (app.chapters_for('event.read'))
           or (p_chapter_id is null and app.can_anywhere('event.read')) ))
      or (p_status = 'draft' and (
              app.holds_all_chapters('event.update')
           or p_chapter_id = any (app.chapters_for('event.update'))
           or (p_chapter_id is null and app.holds_national('event.update')) ))
$$;
revoke all on function app.can_view_event_row(text, uuid) from public, anon;
grant execute on function app.can_view_event_row(text, uuid) to authenticated;

-- Policy target of an event: national gives the national target, otherwise the chapter.
create function internal.event_target(p_scope text, p_chapter_id uuid) returns jsonb
language sql immutable set search_path = '' as $$
  select case when p_scope = 'national' or p_chapter_id is null
              then '{"chapterId":null,"level":"national"}'::jsonb
              else pg_catalog.jsonb_build_object('chapterId', p_chapter_id) end
$$;

-- {en, bg} title with the other language as fallback (mirrors titleWithFallback).
create function internal.event_title(p_event public.events) returns jsonb
language sql immutable set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'en', coalesce(nullif(p_event.title_en, ''), p_event.title_bg),
    'bg', coalesce(nullif(p_event.title_bg, ''), p_event.title_en))
$$;

-- Totals of the replies; null when the caller cannot read the event. Counts every reply row (the same
-- rows the capacity guard counts); locked accounts lose their future replies through the lock hook.
create function internal.event_totals(p_event_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  e public.events%rowtype;
  v_going int;
  v_maybe int;
  v_not int;
  v_left int;
begin
  select * into e from public.events where id = p_event_id;
  if not found or not app.can_view_event_row(e.status, e.chapter_id) then
    return null;
  end if;
  select count(*) filter (where r.status = 'going'), count(*) filter (where r.status = 'maybe'),
         count(*) filter (where r.status = 'not_going')
    into v_going, v_maybe, v_not
    from public.rsvps r where r.event_id = p_event_id;
  v_left := case when e.capacity is null then null else greatest(0, e.capacity - v_going) end;
  return pg_catalog.jsonb_build_object('going', v_going, 'maybe', v_maybe, 'notGoing', v_not,
    'capacity', e.capacity, 'spotsLeft', v_left, 'isFull', coalesce(v_left = 0, false));
end $$;

-- Active members and parents who can read the event and are local to it: a national event goes to
-- everyone who can read events, a chapter event to those whose home chapter or chapter-level role
-- covers it. The actor is excluded. Resolved server-side, never from the client.
create function internal.event_audience(p_event_id uuid) returns uuid[]
language plpgsql stable security definer set search_path = '' as $$
declare
  e public.events%rowtype;
  v_actor uuid := (select auth.uid());
  v_at timestamptz := internal.now();
begin
  select * into e from public.events where id = p_event_id;
  if not found then
    return '{}'::uuid[];
  end if;
  if e.chapter_id is null then
    return coalesce((select pg_catalog.array_agg(m.user_id order by m.user_id)
                       from public.members m
                      where m.status = 'active' and m.user_id is distinct from v_actor
                        and internal.can_for(m.user_id, 'event.read', '{}'::jsonb, v_at)), '{}'::uuid[]);
  end if;
  return coalesce((select pg_catalog.array_agg(distinct u order by u)
                     from unnest(internal.audience_with_permission('event.read', e.chapter_id)) u
                     join public.members m on m.user_id = u
                    where u is distinct from v_actor
                      and (m.chapter_id = e.chapter_id
                           or exists (select 1 from public.role_assignments ra
                                       where ra.user_id = u and ra.ended_at is null and e.chapter_id = any (ra.chapter_ids)))), '{}'::uuid[]);
end $$;

-- Going and maybe repliers who are still active.
create function internal.event_repliers(p_event_id uuid) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(pg_catalog.array_agg(r.user_id order by r.user_id), '{}'::uuid[])
    from public.rsvps r join public.members m on m.user_id = r.user_id
   where r.event_id = p_event_id and r.status in ('going', 'maybe') and m.status = 'active'
$$;

-- Who may appear on an attendance sheet: active accounts of member type active, senior or advisor
-- (never parents, never locked accounts) who are chapter members or have an RSVP or attendance row.
create function internal.event_eligible_attendees(p_event_id uuid) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select m.user_id
    from public.members m
   where m.status = 'active' and m.member_type in ('active', 'senior', 'advisor')
     and (exists (select 1 from public.events e where e.id = p_event_id and e.chapter_id = m.chapter_id)
          or exists (select 1 from public.rsvps r where r.event_id = p_event_id and r.user_id = m.user_id)
          or exists (select 1 from public.attendance a where a.event_id = p_event_id and a.user_id = m.user_id))
$$;

-- Port of nextTranslationState (domain/rules/translations.ts): incomplete is missing, unchanged text keeps
-- the previous state, changed text is reviewed when the editor may review, otherwise needs_review.
-- p_before and p_after are {title, summary, description} objects.
create function internal.events_translation_state(p_prev text, p_before jsonb, p_after jsonb, p_can_review boolean)
returns text language plpgsql immutable set search_path = '' as $$
declare
  f text;
  v_complete boolean := true;
  v_same boolean := true;
begin
  foreach f in array array['title', 'summary', 'description'] loop
    if btrim(coalesce(p_after ->> f, '')) = '' then
      v_complete := false;
    end if;
    if btrim(coalesce(p_before ->> f, '')) <> btrim(coalesce(p_after ->> f, '')) then
      v_same := false;
    end if;
  end loop;
  if not v_complete then
    return 'missing';
  end if;
  if p_prev is not null and p_prev <> 'missing' and v_same then
    return p_prev;
  end if;
  return case when p_can_review then 'reviewed' else 'needs_review' end;
end $$;

-- Field-to-i18n-key issues that block publishing (mirrors eventReadyIssues): both languages complete and
-- a location name in both languages unless the event is online.
create function internal.event_ready_issues(p_row public.events) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  v_issues jsonb := '{}'::jsonb;
  l text;
  f text;
  v_vals jsonb;
begin
  foreach l in array array['en', 'bg'] loop
    v_vals := case l
      when 'en' then pg_catalog.jsonb_build_object('title', p_row.title_en, 'summary', p_row.summary_en, 'description', p_row.description_en)
      else pg_catalog.jsonb_build_object('title', p_row.title_bg, 'summary', p_row.summary_bg, 'description', p_row.description_bg) end;
    if btrim(coalesce(v_vals ->> 'title', '') || coalesce(v_vals ->> 'summary', '') || coalesce(v_vals ->> 'description', '')) = '' then
      v_issues := v_issues || pg_catalog.jsonb_build_object('translations.' || l || '.title',
        case l when 'en' then 'validation.translationMissingEn' else 'validation.translationMissingBg' end);
    else
      foreach f in array array['title', 'summary', 'description'] loop
        if btrim(coalesce(v_vals ->> f, '')) = '' then
          v_issues := v_issues || pg_catalog.jsonb_build_object('translations.' || l || '.' || f, 'validation.required');
        end if;
      end loop;
    end if;
  end loop;
  if not p_row.online then
    if btrim(p_row.location_name_en) = '' then
      v_issues := v_issues || pg_catalog.jsonb_build_object('location.name.en', 'validation.required');
    end if;
    if btrim(p_row.location_name_bg) = '' then
      v_issues := v_issues || pg_catalog.jsonb_build_object('location.name.bg', 'validation.required');
    end if;
  end if;
  return v_issues;
end $$;

-- For chapter_summaries (M3.7): upcoming published events and drafts awaiting approval of one chapter.
create function internal.event_counts(p_chapter uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'upcoming', count(*) filter (where e.status = 'published' and e.starts_at >= internal.now()),
    'pending', count(*) filter (where e.status = 'draft'))
    from public.events e where e.chapter_id = p_chapter
$$;

-- Member lock hook (registered in …200080): a suspended or expelled member frees the seats of future events.
create function internal.release_user_rsvps(p_user uuid) returns void
language sql security definer set search_path = '' as $$
  delete from public.rsvps r
   using public.events e
   where r.event_id = e.id and r.user_id = p_user and r.status in ('going', 'maybe') and e.starts_at > internal.now()
$$;

-- Validates an EventInput-shaped jsonb (eventInputSchema) and returns an events row holding the parsed
-- columns; the RPC fills identity, status and audit columns. Raises PT422 naming the first bad field.
create function internal.event_parse_input(p_input jsonb) returns public.events
language plpgsql stable security definer set search_path = '' as $$
declare
  r public.events;
  v_loc jsonb;
  v_url text;
  v_n numeric;
begin
  if p_input is null or pg_catalog.jsonb_typeof(p_input) <> 'object' then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('input', 'object'));
  end if;
  r.title_en := btrim(coalesce(p_input #>> '{translations,en,title}', ''));
  r.title_bg := btrim(coalesce(p_input #>> '{translations,bg,title}', ''));
  r.summary_en := btrim(coalesce(p_input #>> '{translations,en,summary}', ''));
  r.summary_bg := btrim(coalesce(p_input #>> '{translations,bg,summary}', ''));
  r.description_en := btrim(coalesce(p_input #>> '{translations,en,description}', ''));
  r.description_bg := btrim(coalesce(p_input #>> '{translations,bg,description}', ''));
  if char_length(r.title_en) > 160 then perform internal.raise_validation('validation.tooLong', pg_catalog.jsonb_build_object('translations.en.title', pg_catalog.jsonb_build_object('count', 160))); end if;
  if char_length(r.title_bg) > 160 then perform internal.raise_validation('validation.tooLong', pg_catalog.jsonb_build_object('translations.bg.title', pg_catalog.jsonb_build_object('count', 160))); end if;
  if char_length(r.summary_en) > 300 then perform internal.raise_validation('validation.tooLong', pg_catalog.jsonb_build_object('translations.en.summary', pg_catalog.jsonb_build_object('count', 300))); end if;
  if char_length(r.summary_bg) > 300 then perform internal.raise_validation('validation.tooLong', pg_catalog.jsonb_build_object('translations.bg.summary', pg_catalog.jsonb_build_object('count', 300))); end if;
  if char_length(r.description_en) > 20000 then perform internal.raise_validation('validation.tooLong', pg_catalog.jsonb_build_object('translations.en.description', pg_catalog.jsonb_build_object('count', 20000))); end if;
  if char_length(r.description_bg) > 20000 then perform internal.raise_validation('validation.tooLong', pg_catalog.jsonb_build_object('translations.bg.description', pg_catalog.jsonb_build_object('count', 20000))); end if;
  if r.title_en = '' and r.title_bg = '' then
    perform internal.raise_validation('messages.validation.titleInOneLanguage', pg_catalog.jsonb_build_object('translations.en.title', 'messages.validation.titleInOneLanguage'));
  end if;

  r.scope := p_input ->> 'scope';
  if r.scope is null or r.scope not in ('national', 'chapter') then
    perform internal.raise_validation('validation.selectOption', pg_catalog.jsonb_build_object('scope', 'validation.selectOption'));
  end if;
  if r.scope = 'national' then
    r.chapter_id := null;
  else
    r.chapter_id := internal.try_uuid(p_input ->> 'chapterId');
    if r.chapter_id is null then
      perform internal.raise_validation('validation.selectOption', pg_catalog.jsonb_build_object('chapterId', 'validation.selectOption'));
    end if;
    if not exists (select 1 from public.chapters c where c.id = r.chapter_id) then
      perform internal.raise_validation('messages.validation.unknownChapter', pg_catalog.jsonb_build_object('chapterId', 'messages.validation.unknownChapter'));
    end if;
  end if;
  r.category := p_input ->> 'category';
  if r.category is null or r.category not in ('meeting', 'ceremony', 'service', 'social', 'education', 'sports', 'conference', 'fundraiser') then
    perform internal.raise_validation('validation.selectOption', pg_catalog.jsonb_build_object('category', 'validation.selectOption'));
  end if;

  r.starts_at := internal.try_timestamptz(p_input ->> 'startsAt');
  if r.starts_at is null then
    perform internal.raise_validation('validation.invalidDate', pg_catalog.jsonb_build_object('startsAt', 'validation.invalidDate'));
  end if;
  r.ends_at := internal.try_timestamptz(p_input ->> 'endsAt');
  if r.ends_at is null then
    perform internal.raise_validation('validation.invalidDate', pg_catalog.jsonb_build_object('endsAt', 'validation.invalidDate'));
  end if;
  if r.ends_at <= r.starts_at then
    perform internal.raise_validation('validation.endBeforeStart', pg_catalog.jsonb_build_object('endsAt', 'validation.endBeforeStart'));
  end if;
  if p_input ->> 'registrationDeadline' is not null then
    r.registration_deadline := internal.try_timestamptz(p_input ->> 'registrationDeadline');
    if r.registration_deadline is null then
      perform internal.raise_validation('validation.invalidDate', pg_catalog.jsonb_build_object('registrationDeadline', 'validation.invalidDate'));
    end if;
    if r.registration_deadline > r.starts_at then
      perform internal.raise_validation('messages.validation.deadlineAfterStart', pg_catalog.jsonb_build_object('registrationDeadline', 'messages.validation.deadlineAfterStart'));
    end if;
  end if;

  v_loc := p_input -> 'location';
  if pg_catalog.jsonb_typeof(v_loc) is distinct from 'object' then
    perform internal.raise_validation('validation.required', pg_catalog.jsonb_build_object('location', 'validation.required'));
  end if;
  r.location_name_en := btrim(coalesce(v_loc #>> '{name,en}', ''));
  r.location_name_bg := btrim(coalesce(v_loc #>> '{name,bg}', ''));
  r.address_en := btrim(coalesce(v_loc #>> '{address,en}', ''));
  r.address_bg := btrim(coalesce(v_loc #>> '{address,bg}', ''));
  if char_length(r.location_name_en) > 200 or char_length(r.location_name_bg) > 200 then
    perform internal.raise_validation('validation.tooLong', pg_catalog.jsonb_build_object('location.name', pg_catalog.jsonb_build_object('count', 200)));
  end if;
  if char_length(r.address_en) > 300 or char_length(r.address_bg) > 300 then
    perform internal.raise_validation('validation.tooLong', pg_catalog.jsonb_build_object('location.address', pg_catalog.jsonb_build_object('count', 300)));
  end if;
  if pg_catalog.jsonb_typeof(v_loc -> 'online') is distinct from 'boolean' then
    perform internal.raise_validation('validation.required', pg_catalog.jsonb_build_object('location.online', 'validation.required'));
  end if;
  r.online := (v_loc ->> 'online')::boolean;
  v_url := nullif(btrim(coalesce(v_loc ->> 'url', '')), '');
  if v_url is null and r.online then
    perform internal.raise_validation('validation.required', pg_catalog.jsonb_build_object('location.url', 'validation.required'));
  end if;
  if v_url is not null then
    if char_length(v_url) > 2048 then
      perform internal.raise_validation('validation.tooLong', pg_catalog.jsonb_build_object('location.url', pg_catalog.jsonb_build_object('count', 2048)));
    end if;
    if v_url !~ '^https://\S+$' then
      perform internal.raise_validation('validation.invalidUrl', pg_catalog.jsonb_build_object('location.url', 'validation.invalidUrl'));
    end if;
  end if;
  r.location_url := v_url;

  if pg_catalog.jsonb_typeof(p_input -> 'capacity') = 'number' then
    v_n := (p_input ->> 'capacity')::numeric;
    if v_n <> pg_catalog.trunc(v_n) then
      perform internal.raise_validation('validation.invalidNumber', pg_catalog.jsonb_build_object('capacity', 'validation.invalidNumber'));
    end if;
    if v_n < 1 then
      perform internal.raise_validation('validation.tooSmall', pg_catalog.jsonb_build_object('capacity', pg_catalog.jsonb_build_object('count', 1)));
    end if;
    if v_n > 10000 then
      perform internal.raise_validation('validation.tooBig', pg_catalog.jsonb_build_object('capacity', pg_catalog.jsonb_build_object('count', 10000)));
    end if;
    r.capacity := v_n::int;
  elsif p_input -> 'capacity' is not null and pg_catalog.jsonb_typeof(p_input -> 'capacity') <> 'null' then
    perform internal.raise_validation('validation.invalidNumber', pg_catalog.jsonb_build_object('capacity', 'validation.invalidNumber'));
  else
    r.capacity := null;
  end if;

  r.participant_visibility := p_input ->> 'participantVisibility';
  if r.participant_visibility is null or r.participant_visibility not in ('members', 'organizers') then
    perform internal.raise_validation('validation.selectOption', pg_catalog.jsonb_build_object('participantVisibility', 'validation.selectOption'));
  end if;
  return r;
end $$;

-- Organizer notes are visible to the organizer and to event.update holders in scope (the policy rule).
create function internal.can_see_event_notes(p_event public.events) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_event.organizer_id = (select auth.uid())
      or p_event.chapter_id = any (app.chapters_for('event.update'))
      or app.holds_all_chapters('event.update')
      or (p_event.chapter_id is null and app.holds_national('event.update'))
$$;

-- The EventView object (exact keys). Callers have already checked that the event is readable.
-- p_with_notes false (list items) gives notes = [].
create function internal.event_json(p_event public.events, p_with_notes boolean) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_my text;
  v_manager boolean;
  v_notes jsonb := '[]'::jsonb;
  v_translations jsonb := '{}'::jsonb;
begin
  select r.status into v_my from public.rsvps r where r.event_id = p_event.id and r.user_id = v_uid;
  v_manager := app.can_obj('event.update', p_event.chapter_id);
  if p_with_notes and internal.can_see_event_notes(p_event) then
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', n.id, 'authorId', n.author_id, 'body', n.body,
             'createdAt', internal.iso(n.created_at)) order by n.created_at, n.id), '[]'::jsonb)
      into v_notes from public.event_notes n where n.event_id = p_event.id;
  end if;
  if btrim(p_event.title_en || p_event.summary_en || p_event.description_en) <> '' then
    v_translations := v_translations || pg_catalog.jsonb_build_object('en', pg_catalog.jsonb_build_object(
      'title', p_event.title_en, 'summary', p_event.summary_en, 'description', p_event.description_en));
  end if;
  if btrim(p_event.title_bg || p_event.summary_bg || p_event.description_bg) <> '' then
    v_translations := v_translations || pg_catalog.jsonb_build_object('bg', pg_catalog.jsonb_build_object(
      'title', p_event.title_bg, 'summary', p_event.summary_bg, 'description', p_event.description_bg));
  end if;
  return pg_catalog.jsonb_build_object(
    'id', p_event.id,
    'status', p_event.status,
    'scope', p_event.scope,
    'chapterId', p_event.chapter_id,
    'category', p_event.category,
    'translations', v_translations,
    'translationStatus', pg_catalog.jsonb_build_object('en', p_event.translation_status_en, 'bg', p_event.translation_status_bg),
    'startsAt', internal.iso(p_event.starts_at),
    'endsAt', internal.iso(p_event.ends_at),
    'registrationDeadline', internal.iso(p_event.registration_deadline),
    'location', pg_catalog.jsonb_build_object(
      'name', internal.loc(p_event.location_name_en, p_event.location_name_bg),
      'address', internal.loc(p_event.address_en, p_event.address_bg),
      'online', p_event.online,
      'url', case when v_manager or v_my in ('going', 'maybe') then p_event.location_url else null end),
    'organizerId', p_event.organizer_id,
    'capacity', p_event.capacity,
    'participantVisibility', p_event.participant_visibility,
    'notes', v_notes,
    'cancelledReason', p_event.cancelled_reason,
    'cancelledAt', internal.iso(p_event.cancelled_at),
    'publishedAt', internal.iso(p_event.published_at),
    'imageUrl', p_event.image_path,
    'createdBy', p_event.created_by,
    'createdAt', internal.iso(p_event.created_at),
    'updatedAt', internal.iso(p_event.updated_at),
    'organizer', internal.person_ref(p_event.organizer_id),
    'chapterName', (select internal.loc(c.name_en, c.name_bg) from public.chapters c where c.id = p_event.chapter_id),
    'myRsvp', v_my,
    'totals', internal.event_totals(p_event.id));
end $$;

-- Notification payload helpers (title and summary are {en, bg}; the date is one numeric text).
create function internal.event_notify_params(p_event public.events) returns jsonb
language sql immutable set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'title', internal.event_title(p_event),
    'summary', internal.loc(coalesce(nullif(p_event.summary_en, ''), p_event.summary_bg), coalesce(nullif(p_event.summary_bg, ''), p_event.summary_en)),
    'date', internal.loc(pg_catalog.to_char(p_event.starts_at at time zone 'Europe/Sofia', 'DD.MM.YYYY HH24:MI'),
                         pg_catalog.to_char(p_event.starts_at at time zone 'Europe/Sofia', 'DD.MM.YYYY HH24:MI')))
$$;

create function internal.event_link(p_event_id uuid) returns jsonb
language sql immutable set search_path = '' as $$
  select pg_catalog.jsonb_build_object('to', '/events/' || p_event_id::text, 'entityType', 'event', 'entityId', p_event_id::text)
$$;

revoke all on function internal.event_target(text, uuid), internal.event_title(public.events), internal.event_totals(uuid),
  internal.event_audience(uuid), internal.event_repliers(uuid), internal.event_eligible_attendees(uuid),
  internal.events_translation_state(text, jsonb, jsonb, boolean), internal.event_ready_issues(public.events),
  internal.event_counts(uuid), internal.release_user_rsvps(uuid), internal.event_parse_input(jsonb),
  internal.can_see_event_notes(public.events), internal.event_json(public.events, boolean),
  internal.event_notify_params(public.events), internal.event_link(uuid) from public, anon, authenticated;
