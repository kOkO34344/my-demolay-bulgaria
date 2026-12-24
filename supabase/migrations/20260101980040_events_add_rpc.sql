-- M2i.1: public.add_event, the member's own way to put an event on their chapter's calendar.
-- Published at once, no approval; the Master Councillor, Chairman and Secretary of the chapter are told (ids only) and can look.
-- Order: identity, replay, parse, authorise, window, limits, write, audit, notify. Nothing the caller sends can set status,
-- organizer, created_by, the flags, the image or the participant-list setting.
create function public.add_event(p_input jsonb, p_event_id uuid default null, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid;
  v_replay boolean;
  v_now timestamptz := internal.now();
  r public.events;
  e public.events;
  v_id uuid;
  v_review boolean;
begin
  v_uid := internal.events_actor();
  v_replay := internal.audit_replay(v_uid, p_request_id, 'event.added');
  if v_replay then
    select a.entity_id::uuid into v_id from public.audit_log a where a.actor_id = v_uid and a.request_id = p_request_id;
    return internal.event_json(internal.event_load(v_id, false), true);
  end if;

  if p_input is null or pg_catalog.jsonb_typeof(p_input) <> 'object' then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('input', 'object'));
  end if;
  r := internal.event_parse_input(p_input || '{"participantVisibility":"organizers"}'::jsonb);

  -- 1. authorise: a chapter event of the caller's own chapter (event.add is held at chapter scope)
  if r.scope <> 'chapter' or not app.can_obj('event.add', r.chapter_id) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  -- 2. window
  if r.starts_at < v_now - pg_catalog.make_interval(days => app.limit('EVENT_ADD_MAX_DAYS_BACK'))
     or r.starts_at > v_now + pg_catalog.make_interval(days => app.limit('EVENT_ADD_MAX_DAYS_AHEAD')) then
    perform internal.raise_validation('eventsOpenDb.errors.dateWindow', pg_catalog.jsonb_build_object('startsAt', 'eventsOpenDb.errors.dateWindow'));
  end if;
  -- 3. abuse guard
  perform internal.rate_limit_hit('event_add', v_uid::text, app.limit('EVENT_ADD_PER_HOUR'));
  if (select count(*) from public.events x
       where x.created_by = v_uid and x.open_added and x.created_at > v_now - interval '24 hours') >= app.limit('EVENT_ADD_PER_DAY') then
    perform internal.raise_conflict('eventsOpenDb.errors.dailyLimit');
  end if;
  if (select count(*) from public.events x
       where x.chapter_id = r.chapter_id and x.open_added and x.status <> 'cancelled' and x.ends_at >= v_now)
       >= app.limit('EVENT_OPEN_UPCOMING_PER_CHAPTER') then
    perform internal.raise_conflict('eventsOpenDb.errors.chapterFull');
  end if;

  -- 4. content: one language is enough, no image, the participant list stays with the organizers
  v_review := app.can_obj('translation.review', r.chapter_id);
  r.translation_status_en := internal.events_translation_state(null, null,
    pg_catalog.jsonb_build_object('title', r.title_en, 'summary', r.summary_en, 'description', r.description_en), v_review);
  r.translation_status_bg := internal.events_translation_state(null, null,
    pg_catalog.jsonb_build_object('title', r.title_bg, 'summary', r.summary_bg, 'description', r.description_bg), v_review);

  -- 5. write
  v_id := coalesce(p_event_id, extensions.gen_random_uuid());
  if exists (select 1 from public.events x where x.id = v_id) then
    perform internal.raise_conflict('eventsOpenDb.errors.unavailable');
  end if;
  insert into public.events (id, status, scope, chapter_id, category, title_en, title_bg, summary_en, summary_bg,
    description_en, description_bg, translation_status_en, translation_status_bg, starts_at, ends_at, registration_deadline,
    location_name_en, location_name_bg, address_en, address_bg, online, location_url, organizer_id, created_by, capacity,
    participant_visibility, published_at, open_added, needs_details)
  values (v_id, 'published', 'chapter', r.chapter_id, r.category, r.title_en, r.title_bg, r.summary_en, r.summary_bg,
    r.description_en, r.description_bg, r.translation_status_en, r.translation_status_bg, r.starts_at, r.ends_at, r.registration_deadline,
    r.location_name_en, r.location_name_bg, r.address_en, r.address_bg, r.online, r.location_url, v_uid, v_uid, r.capacity,
    'organizers', v_now, true, false)
  returning * into e;

  -- 6. audit: ids only (no title, no name, no text)
  perform internal.audit_append('event.added', 'event', v_id::text, e.chapter_id, null, 'messages.audit.eventAdded', '{}'::jsonb,
    pg_catalog.jsonb_build_object('eventId', v_id, 'chapterId', e.chapter_id), null, false, p_request_id);
  -- 7. notify the chapter's officers (params are ids only; in-app only; the actor is skipped by notify_users)
  -- No actor is recorded: the notification read returns actorId to the client, which would name the creator to the officers.
  -- The creator is dropped from the recipients here instead (notify_users would have skipped the actor).
  perform internal.notify_users(pg_catalog.array_remove(internal.event_chapter_officers(e.chapter_id), v_uid), 'events', 'messages.notifications.eventAdded',
    pg_catalog.jsonb_build_object('eventId', v_id, 'chapterId', e.chapter_id), internal.event_link(v_id), null, 'event.added:' || v_id::text);
  return internal.event_json(e, true);
end $$;
