-- Past events with photos (owner decision 2026-12-23): events of the old app come in as ordinary past events.
--
--  * public.events gains import_key (unique, null for events made in the app) and date_precision ('exact' or 'month'; a
--    month-precision event has an assumed day, so the screens show month and year only).
--  * public.event_photos: the gallery of an event. Files live in the private 'event-images' bucket under
--    events/<event_id>/..., so the existing storage SELECT policy (event_image_can_read) already gates them. The table is
--    readable by authenticated through the events policy itself (the subquery on public.events runs under its RLS), and
--    written only by service_event_import (service role) below.
--  * public.service_event_import(p, p_actor): the one door for the sysadmin script (scripts/events-import). Service role
--    only; the actor must hold system.manage. It upserts up to 50 events per call by import_key, computes the Europe/Sofia
--    times here (one source of truth, DST included) and upserts the photo rows of each event. Each created or changed event
--    gets one event.imported audit row (the commit-time guard of public.events asks for a row per event); an unchanged event
--    writes nothing. No notification, no RSVP and no account is created.
--  * internal.event_json (copy of the M2b.6 body) gains datePrecision, photoCount and photos. List items carry the cover
--    only; get_event carries the whole gallery. The event images stay storage paths until the adapter signs them.
--
-- Payload: { organizerId, events: [ { id, importKey, scope, chapterCode?, category, titleBg, summaryEn?, startsOn,
--   startTime?, endsOn?, datePrecision, locationBg?, cityBg?, restricted?, photos: [ { path, position, captionBg?, captionEn? } ] } ] }

alter table public.events
  add column import_key text unique check (import_key is null or char_length(import_key) between 1 and 200),
  add column date_precision text not null default 'exact' check (date_precision in ('exact', 'month'));
comment on column public.events.import_key is 'Key of the row in the old-app import (null for events created in the app). Makes the import idempotent.';
comment on column public.events.date_precision is 'exact: the stored date and time are real. month: the day is assumed and the screens show month and year only.';

create table public.event_photos (
  id         uuid primary key default extensions.gen_random_uuid(),
  event_id   uuid not null references public.events (id) on delete cascade,
  path       text not null check (path ~ '^events/[0-9a-f-]{36}/[A-Za-z0-9._-]{1,120}[.](jpg|jpeg|png|webp)$' and path !~* '^(data:|https?:)'),
  position   int not null check (position >= 0),
  caption_bg text not null default '' check (char_length(caption_bg) <= 300),
  caption_en text not null default '' check (char_length(caption_en) <= 300),
  created_at timestamptz not null default internal.now(),
  constraint event_photos_path_event check (path like 'events/' || event_id::text || '/%'),
  constraint event_photos_event_position unique (event_id, position),
  constraint event_photos_path_unique unique (path)
);
comment on table public.event_photos is 'Gallery of an event (files in the private event-images bucket). Readable where the event is readable; written only by service_event_import.';
alter table public.event_photos enable row level security;
alter table public.event_photos force row level security;
revoke all on public.event_photos from public, anon, authenticated;
grant select on public.event_photos to authenticated;
create policy event_photos_select on public.event_photos for select to authenticated
  using (exists (select 1 from public.events e where e.id = event_id));

insert into app.audit_actions (code) values ('event.imported') on conflict do nothing;
-- Append to the list the earlier bands built (the translation actions of the integration band are in it): register_require_audit
-- would replace it. The guard trigger already exists.
update internal.require_audit_registry set allowed_actions = allowed_actions || array['event.imported']
 where table_name = 'public.events'::regclass and not ('event.imported' = any (allowed_actions));

create or replace function internal.event_json(p_event public.events, p_with_notes boolean) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_my text;
  v_manager boolean;
  v_notes jsonb := '[]'::jsonb;
  v_translations jsonb := '{}'::jsonb;
  v_photos jsonb;
begin
  select r.status into v_my from public.rsvps r where r.event_id = p_event.id and r.user_id = v_uid;
  v_manager := app.can_obj('event.update', p_event.chapter_id);
  if p_with_notes and internal.can_see_event_notes(p_event) then
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', n.id, 'authorId', n.author_id, 'body', n.body,
             'createdAt', internal.iso(n.created_at)) order by n.created_at, n.id), '[]'::jsonb)
      into v_notes from public.event_notes n where n.event_id = p_event.id;
  end if;
  -- The gallery: every photo for the detail read, only the cover for list items (photoCount tells the rest).
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', x.id, 'path', x.path, 'position', x.position,
           'caption', internal.loc(x.caption_en, x.caption_bg)) order by x.position, x.id), '[]'::jsonb)
    into v_photos
    from (select ph.id, ph.path, ph.position, ph.caption_en, ph.caption_bg from public.event_photos ph
           where ph.event_id = p_event.id order by ph.position, ph.id limit case when p_with_notes then 200 else 1 end) x;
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
    'obligatoryDay', p_event.obligatory_day,
    'notes', v_notes,
    'cancelledReason', p_event.cancelled_reason,
    'cancelledAt', internal.iso(p_event.cancelled_at),
    'publishedAt', internal.iso(p_event.published_at),
    'imageUrl', p_event.image_path,
    'datePrecision', p_event.date_precision,
    'photoCount', (select count(*) from public.event_photos ph where ph.event_id = p_event.id),
    'photos', v_photos,
    'createdBy', p_event.created_by,
    'createdAt', internal.iso(p_event.created_at),
    'updatedAt', internal.iso(p_event.updated_at),
    'organizer', internal.person_ref(p_event.organizer_id),
    'chapterName', (select internal.loc(c.name_en, c.name_bg) from public.chapters c where c.id = p_event.chapter_id),
    'myRsvp', v_my,
    'totals', internal.event_totals(p_event.id));
end $$;

-- ---------------------------------------------------------------------------------------------
-- service_event_import
-- ---------------------------------------------------------------------------------------------
create function internal.past_import_text(p_val jsonb, p_key text) returns text
language sql immutable set search_path = '' as $$
  select pg_catalog.btrim(coalesce(p_val ->> p_key, ''))
$$;

create function public.service_event_import(p jsonb, p_actor uuid, p_request_id uuid default null) returns jsonb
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

revoke all on function internal.past_import_text(jsonb, text) from public, anon, authenticated;
revoke all on function public.service_event_import(jsonb, uuid, uuid) from public, anon, authenticated;
grant execute on function public.service_event_import(jsonb, uuid, uuid) to service_role;
