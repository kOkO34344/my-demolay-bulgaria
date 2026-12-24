-- Follow-ups to past events with photos.
--  * update_event: moving the start or the end of a month-precision event makes its date exact (the day is now a known fact).
--    The body is the one of 20260101700060 plus the date_precision assignment; the audit rows are unchanged.
--  * service_event_import: events.image_path is set to the first photo (lowest position), so the cover works wherever image_path
--    is read. It is cleared when the import removes all photos and image_path pointed at one of them. A re-run backfills events
--    imported before this migration, and stays idempotent (a matching cover is not a change).

create or replace function public.update_event(p_event_id uuid, p_input jsonb, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid;
  v_replay boolean;
  r public.events;
  e public.events;
  v_going int;
  v_review boolean;
  v_moved boolean;
  v_material boolean;
  v_issues jsonb;
  v_fields text[];
  v_obligatory text;
begin
  v_uid := internal.events_actor();
  v_replay := internal.audit_replay(v_uid, p_request_id, 'event.updated');
  r := internal.event_parse_input(p_input);
  e := internal.event_load(p_event_id, true);
  if not app.can_obj('event.update', e.chapter_id) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if not v_replay then
    if e.status = 'cancelled' then
      perform internal.raise_conflict('eventsDb.errors.invalidTransition');
    end if;
    v_moved := r.scope is distinct from e.scope or r.chapter_id is distinct from e.chapter_id;
    if v_moved then
      if not app.can_obj('event.create', r.chapter_id) then
        perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
      end if;
      -- notes and attendance carry the denormalized chapter and are guarded; moving such an event is refused
      if exists (select 1 from public.event_notes n where n.event_id = e.id)
         or exists (select 1 from public.attendance a where a.event_id = e.id) then
        perform internal.raise_conflict('eventsDb.errors.moveBlocked');
      end if;
    end if;
    if e.status = 'published' then
      v_issues := internal.event_ready_issues(r);
      if v_issues <> '{}'::jsonb then
        perform internal.raise_validation('eventsDb.errors.notReady', v_issues);
      end if;
    end if;
    if r.capacity is not null then
      select count(*) into v_going from public.rsvps x where x.event_id = e.id and x.status = 'going';
      if r.capacity < v_going then
        perform internal.raise_validation('messages.validation.capacityBelowGoing',
          pg_catalog.jsonb_build_object('capacity', pg_catalog.jsonb_build_object('count', v_going)));
      end if;
    end if;

    -- the tag is kept when the input has no obligatoryDay key, cleared by JSON null
    v_obligatory := case when p_input ? 'obligatoryDay' then r.obligatory_day else e.obligatory_day end;
    v_review := app.can_obj('translation.review', r.chapter_id);
    v_material := e.starts_at is distinct from r.starts_at or e.ends_at is distinct from r.ends_at
      or e.registration_deadline is distinct from r.registration_deadline
      or e.location_name_en is distinct from r.location_name_en or e.location_name_bg is distinct from r.location_name_bg
      or e.address_en is distinct from r.address_en or e.address_bg is distinct from r.address_bg
      or e.online is distinct from r.online or e.location_url is distinct from r.location_url
      or v_moved;
    v_fields := pg_catalog.array_remove(array[
      case when e.title_en is distinct from r.title_en or e.title_bg is distinct from r.title_bg then 'title' end,
      case when e.summary_en is distinct from r.summary_en or e.summary_bg is distinct from r.summary_bg then 'summary' end,
      case when e.description_en is distinct from r.description_en or e.description_bg is distinct from r.description_bg then 'description' end,
      case when e.category is distinct from r.category then 'category' end,
      case when e.starts_at is distinct from r.starts_at or e.ends_at is distinct from r.ends_at then 'schedule' end,
      case when e.registration_deadline is distinct from r.registration_deadline then 'registrationDeadline' end,
      case when e.location_name_en is distinct from r.location_name_en or e.location_name_bg is distinct from r.location_name_bg
             or e.address_en is distinct from r.address_en or e.address_bg is distinct from r.address_bg
             or e.online is distinct from r.online or e.location_url is distinct from r.location_url then 'location' end,
      case when v_moved then 'scope' end,
      case when e.capacity is distinct from r.capacity then 'capacity' end,
      case when e.participant_visibility is distinct from r.participant_visibility then 'participantVisibility' end,
      case when e.obligatory_day is distinct from v_obligatory then 'obligatoryDay' end], null);

    update public.events set
      scope = r.scope, chapter_id = r.chapter_id, category = r.category,
      title_en = r.title_en, title_bg = r.title_bg, summary_en = r.summary_en, summary_bg = r.summary_bg,
      description_en = r.description_en, description_bg = r.description_bg,
      translation_status_en = internal.events_translation_state(e.translation_status_en,
        pg_catalog.jsonb_build_object('title', e.title_en, 'summary', e.summary_en, 'description', e.description_en),
        pg_catalog.jsonb_build_object('title', r.title_en, 'summary', r.summary_en, 'description', r.description_en), v_review),
      translation_status_bg = internal.events_translation_state(e.translation_status_bg,
        pg_catalog.jsonb_build_object('title', e.title_bg, 'summary', e.summary_bg, 'description', e.description_bg),
        pg_catalog.jsonb_build_object('title', r.title_bg, 'summary', r.summary_bg, 'description', r.description_bg), v_review),
      starts_at = r.starts_at, ends_at = r.ends_at, registration_deadline = r.registration_deadline,
      location_name_en = r.location_name_en, location_name_bg = r.location_name_bg,
      address_en = r.address_en, address_bg = r.address_bg, online = r.online, location_url = r.location_url,
      capacity = r.capacity, participant_visibility = r.participant_visibility, obligatory_day = v_obligatory,
      date_precision = case when e.date_precision = 'month' and (e.starts_at is distinct from r.starts_at or e.ends_at is distinct from r.ends_at)
                            then 'exact' else e.date_precision end
     where id = e.id;
    if v_moved then
      update public.rsvps set event_chapter_id = r.chapter_id where event_id = e.id;
    end if;
    select * into r from public.events where id = e.id;

    perform internal.audit_append('event.updated', 'event', e.id::text, r.chapter_id, null, 'messages.audit.eventUpdated',
      pg_catalog.jsonb_build_object('title', internal.event_title(r)),
      pg_catalog.jsonb_build_object('eventId', e.id, 'fields', pg_catalog.to_jsonb(v_fields)), null, false, p_request_id);
    if e.capacity is distinct from r.capacity then
      perform internal.audit_append('event.capacity_changed', 'event', e.id::text, r.chapter_id, null,
        case when r.capacity is null then 'messages.audit.eventCapacityUnlimited' else 'messages.audit.eventCapacityChanged' end,
        pg_catalog.jsonb_build_object('title', internal.event_title(r), 'capacity', r.capacity),
        pg_catalog.jsonb_build_object('from', e.capacity, 'to', r.capacity));
    end if;
    if e.participant_visibility is distinct from r.participant_visibility then
      perform internal.audit_append('event.visibility_changed', 'event', e.id::text, r.chapter_id, null,
        'messages.audit.eventVisibilityChanged',
        pg_catalog.jsonb_build_object('title', internal.event_title(r), 'visibility',
          case r.participant_visibility when 'members' then internal.loc('all members', 'всички членове')
                                        else internal.loc('organizers only', 'само организаторите') end),
        pg_catalog.jsonb_build_object('from', e.participant_visibility, 'to', r.participant_visibility));
    end if;
    -- repliers hear about material changes of a published event only (never on every save)
    if r.status = 'published' and v_material then
      perform internal.notify_users(internal.event_repliers(e.id), 'events', 'messages.notifications.eventUpdated',
        pg_catalog.jsonb_build_object('title', internal.event_title(r)), internal.event_link(e.id), v_uid);
    end if;
  else
    select * into r from public.events where id = e.id;
  end if;
  return internal.event_json(r, true);
end $$;

create or replace function public.service_event_import(p jsonb, p_actor uuid, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_events jsonb;
  v_organizer uuid;
  v_n int;
  v_i int;
  e jsonb;
  v_created int := 0;
  v_updated int := 0;
  v_unchanged int := 0;
  v_photo_rows int := 0;
  v_id uuid;
  v_key text;
  v_code text;
  v_chapter uuid;
  v_scope text;
  v_category text;
  v_title text;
  v_summary text;
  v_restricted boolean;
  v_on date;
  v_end_on date;
  v_time text;
  v_starts timestamptz;
  v_ends timestamptz;
  v_precision text;
  v_loc text;
  v_city text;
  v_old public.events%rowtype;
  v_changed boolean;
  v_photos jsonb;
  v_photo jsonb;
  v_have jsonb;
  v_cover text;
  v_want jsonb;
begin
  if not internal.people_actor_ok(p_actor, 'system.manage') then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  v_events := p -> 'events';
  if v_events is null or pg_catalog.jsonb_typeof(v_events) <> 'array' or pg_catalog.jsonb_array_length(v_events) > 50 then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('events', 'array'));
  end if;
  v_organizer := internal.try_uuid(p ->> 'organizerId');
  if v_organizer is null or not exists (select 1 from public.members m where m.user_id = v_organizer and m.status = 'active') then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('organizerId', 'validation.selectOption'));
  end if;
  v_n := pg_catalog.jsonb_array_length(v_events);

  for v_i in 0 .. v_n - 1 loop
    e := v_events -> v_i;
    v_key := internal.past_import_text(e, 'importKey');
    v_id := internal.try_uuid(e ->> 'id');
    v_scope := internal.past_import_text(e, 'scope');
    v_category := internal.past_import_text(e, 'category');
    v_title := internal.past_import_text(e, 'titleBg');
    v_summary := internal.past_import_text(e, 'summaryEn');
    v_restricted := coalesce((e ->> 'restricted') = 'true', false);
    v_loc := internal.past_import_text(e, 'locationBg');
    v_city := internal.past_import_text(e, 'cityBg');
    v_precision := coalesce(nullif(internal.past_import_text(e, 'datePrecision'), ''), 'exact');
    v_on := internal.try_date(e ->> 'startsOn');
    v_end_on := coalesce(internal.try_date(nullif(e ->> 'endsOn', '')), v_on);
    v_time := coalesce(nullif(internal.past_import_text(e, 'startTime'), ''), '18:00');
    if v_key = '' or v_id is null or v_on is null or v_end_on < v_on or v_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
       or v_title = '' or char_length(v_title) > 160 or char_length(v_loc) > 200 or char_length(v_city) > 300
       or v_scope not in ('national', 'chapter') or v_precision not in ('exact', 'month')
       or v_category not in ('meeting', 'ceremony', 'service', 'social', 'education', 'sports', 'conference', 'fundraiser') then
      perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('index', v_i));
    end if;
    if v_restricted then
      v_summary := '';
    end if;
    if char_length(v_summary) > 300 then
      perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('index', v_i, 'field', 'summaryEn'));
    end if;
    if v_scope = 'national' then
      v_chapter := null;
    else
      v_code := pg_catalog.upper(internal.past_import_text(e, 'chapterCode'));
      select rc.chapter_id into v_chapter from public.registry_chapter_codes rc where rc.code = v_code;
      if v_chapter is null then
        perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('index', v_i, 'field', 'chapterCode'));
      end if;
    end if;
    -- Europe/Sofia wall-clock times; the default length is three hours (a multi-day event ends on its last day at the same time).
    v_starts := ((v_on::text || ' ' || v_time)::timestamp) at time zone 'Europe/Sofia';
    v_ends := ((v_end_on::text || ' ' || v_time)::timestamp + interval '3 hours') at time zone 'Europe/Sofia';

    select * into v_old from public.events x where x.import_key = v_key;
    if not found then
      if exists (select 1 from public.events x where x.id = v_id) then
        perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('index', v_i, 'field', 'id'));
      end if;
      insert into public.events (id, status, scope, chapter_id, category, title_bg, summary_en, translation_status_en, translation_status_bg,
        starts_at, ends_at, location_name_bg, address_bg, organizer_id, created_by, participant_visibility, published_at,
        import_key, date_precision)
      values (v_id, 'published', v_scope, v_chapter, v_category, v_title, v_summary,
        case when v_summary = '' then 'missing' else 'needs_review' end, 'reviewed',
        v_starts, v_ends, v_loc, v_city, v_organizer, v_organizer,
        case when v_restricted then 'organizers' else 'members' end, internal.now(), v_key, v_precision);
      v_changed := true;
      v_created := v_created + 1;
    else
      v_id := v_old.id;
      v_changed := (v_old.scope, v_old.chapter_id, v_old.category, v_old.title_bg, v_old.summary_en, v_old.starts_at, v_old.ends_at,
                    v_old.location_name_bg, v_old.address_bg, v_old.participant_visibility, v_old.date_precision)
        is distinct from (v_scope, v_chapter, v_category, v_title, v_summary, v_starts, v_ends, v_loc, v_city,
                          case when v_restricted then 'organizers' else 'members' end, v_precision);
      if v_changed then
        update public.events set scope = v_scope, chapter_id = v_chapter, category = v_category, title_bg = v_title, summary_en = v_summary,
               translation_status_en = case when v_summary = '' then 'missing' else 'needs_review' end,
               starts_at = v_starts, ends_at = v_ends, location_name_bg = v_loc, address_bg = v_city,
               participant_visibility = case when v_restricted then 'organizers' else 'members' end, date_precision = v_precision
         where id = v_id;
      end if;
    end if;

    -- Photos: the paths are fixed by the script (events/<id>/<n>.jpg), so a re-run replaces rows and files in place.
    v_photos := coalesce(nullif(e -> 'photos', 'null'::jsonb), '[]'::jsonb);
    if pg_catalog.jsonb_typeof(v_photos) <> 'array' or pg_catalog.jsonb_array_length(v_photos) > 100 then
      perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('index', v_i, 'field', 'photos'));
    end if;
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('path', ph.path, 'position', ph.position,
             'captionBg', ph.caption_bg, 'captionEn', ph.caption_en) order by ph.position), '[]'::jsonb)
      into v_have from public.event_photos ph where ph.event_id = v_id;
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('path', x ->> 'path', 'position', (x ->> 'position')::int,
             'captionBg', internal.past_import_text(x, 'captionBg'), 'captionEn', internal.past_import_text(x, 'captionEn'))
             order by (x ->> 'position')::int), '[]'::jsonb)
      into v_want from pg_catalog.jsonb_array_elements(v_photos) x;
    if v_have is distinct from v_want then
      v_changed := true;
      delete from public.event_photos where event_id = v_id;
      for v_photo in select * from pg_catalog.jsonb_array_elements(v_photos) loop
        insert into public.event_photos (event_id, path, position, caption_bg, caption_en)
        values (v_id, v_photo ->> 'path', (v_photo ->> 'position')::int,
                internal.past_import_text(v_photo, 'captionBg'), internal.past_import_text(v_photo, 'captionEn'));
        v_photo_rows := v_photo_rows + 1;
      end loop;
    end if;

    -- The cover: events.image_path is the first photo, so every reader of image_path shows it. A re-run backfills it.
    select x ->> 'path' into v_cover from pg_catalog.jsonb_array_elements(v_photos) x order by (x ->> 'position')::int limit 1;
    if v_cover is not null then
      if (select ev.image_path from public.events ev where ev.id = v_id) is distinct from v_cover then
        update public.events set image_path = v_cover where id = v_id;
        v_changed := true;
      end if;
    elsif exists (select 1 from public.events ev where ev.id = v_id and ev.image_path is not null
                    and ev.image_path in (select h ->> 'path' from pg_catalog.jsonb_array_elements(v_have) h)) then
      update public.events set image_path = null where id = v_id;
      v_changed := true;
    end if;

    if v_changed then
      if v_old.id is not null then
        v_updated := v_updated + 1;
      end if;
      perform internal.audit_append('event.imported', 'event', v_id::text, v_chapter, null, 'eventsDb.audit.imported', '{}'::jsonb,
        pg_catalog.jsonb_build_object('photos', pg_catalog.jsonb_array_length(v_photos)), p_actor, false, null);
    else
      v_unchanged := v_unchanged + 1;
    end if;
    v_old := null;
  end loop;

  return pg_catalog.jsonb_build_object('created', v_created, 'updated', v_updated, 'unchanged', v_unchanged);
end $$;

-- backfill events imported before this migration
update public.events e set image_path = (select ph.path from public.event_photos ph where ph.event_id = e.id order by ph.position, ph.id limit 1)
 where e.import_key is not null and e.image_path is null and exists (select 1 from public.event_photos ph where ph.event_id = e.id);
