-- Obligatory-day tag on events (M2b.6, owner answer; the mock of M2b.1 is the contract).
--
--  * public.events gains the nullable column obligatory_day (one of the seven DeMolay obligatory days) with a
--    partial index, and the participant list now defaults to 'members' (the RPCs always pass the value; the
--    default keeps direct inserts and the mock aligned). Parents still never see participant lists.
--  * The four event functions below are `create or replace` copies of the M3.2 bodies (…200040 and …200050)
--    changed ONLY in the lines that handle obligatory_day:
--      internal.event_parse_input  reads obligatoryDay (absent or JSON null: no day; other than the seven: PT422
--                                  validation.selectOption on the field obligatoryDay);
--      internal.event_json         adds the key obligatoryDay;
--      public.create_event         inserts the column;
--      public.update_event         keeps the stored tag when the input has no obligatoryDay key, clears it on JSON
--                                  null, adds `obligatoryDay` to the audit metadata `fields` on a change. It is
--                                  not a material change, so no notification is written.

alter table public.events
  add column obligatory_day text check (obligatory_day in ('frank_land', 'comfort', 'patriots', 'devotional', 'educational', 'parents', 'government'));
create index events_obligatory_day_idx on public.events (obligatory_day, starts_at) where obligatory_day is not null;
alter table public.events alter column participant_visibility set default 'members';

-- authenticated holds a table-level SELECT on public.events (…200010), so the new column is readable under the
-- existing event policies; nothing else changes for the row policies.

create or replace function internal.event_parse_input(p_input jsonb) returns public.events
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
  -- obligatory day: absent or JSON null means no day; the update RPC keeps the stored value when the key is absent
  if p_input ? 'obligatoryDay' and pg_catalog.jsonb_typeof(p_input -> 'obligatoryDay') <> 'null' then
    r.obligatory_day := case when pg_catalog.jsonb_typeof(p_input -> 'obligatoryDay') = 'string' then p_input ->> 'obligatoryDay' end;
    if r.obligatory_day is null or r.obligatory_day not in ('frank_land', 'comfort', 'patriots', 'devotional', 'educational', 'parents', 'government') then
      perform internal.raise_validation('validation.selectOption', pg_catalog.jsonb_build_object('obligatoryDay', 'validation.selectOption'));
    end if;
  else
    r.obligatory_day := null;
  end if;
  return r;
end $$;

create or replace function internal.event_json(p_event public.events, p_with_notes boolean) returns jsonb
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
    'obligatoryDay', p_event.obligatory_day,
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

create or replace function public.create_event(
  p_input jsonb, p_publish boolean default false, p_event_id uuid default null, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid;
  v_replay boolean;
  r public.events;
  e public.events;
  v_id uuid;
  v_review boolean;
  v_issues jsonb;
  v_publish boolean := coalesce(p_publish, false);
begin
  v_uid := internal.events_actor();
  v_replay := internal.audit_replay(v_uid, p_request_id, 'event.created');
  if v_replay then
    select a.entity_id::uuid into v_id from public.audit_log a where a.actor_id = v_uid and a.request_id = p_request_id;
    return internal.event_json(internal.event_load(v_id, false), true);
  end if;

  r := internal.event_parse_input(p_input);
  if not app.can_obj('event.create', r.chapter_id) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if v_publish and not app.can_obj('event.approve', r.chapter_id) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;

  v_review := app.can_obj('translation.review', r.chapter_id);
  r.translation_status_en := internal.events_translation_state(null, null,
    pg_catalog.jsonb_build_object('title', r.title_en, 'summary', r.summary_en, 'description', r.description_en), v_review);
  r.translation_status_bg := internal.events_translation_state(null, null,
    pg_catalog.jsonb_build_object('title', r.title_bg, 'summary', r.summary_bg, 'description', r.description_bg), v_review);
  if v_publish then
    v_issues := internal.event_ready_issues(r);
    if v_issues <> '{}'::jsonb then
      perform internal.raise_validation('eventsDb.errors.notReady', v_issues);
    end if;
  end if;

  v_id := coalesce(p_event_id, extensions.gen_random_uuid());
  insert into public.events (id, status, scope, chapter_id, category, title_en, title_bg, summary_en, summary_bg,
    description_en, description_bg, translation_status_en, translation_status_bg, starts_at, ends_at, registration_deadline,
    location_name_en, location_name_bg, address_en, address_bg, online, location_url, organizer_id, created_by, capacity,
    participant_visibility, obligatory_day, published_at)
  values (v_id, case when v_publish then 'published' else 'draft' end, r.scope, r.chapter_id, r.category, r.title_en, r.title_bg,
    r.summary_en, r.summary_bg, r.description_en, r.description_bg, r.translation_status_en, r.translation_status_bg,
    r.starts_at, r.ends_at, r.registration_deadline, r.location_name_en, r.location_name_bg, r.address_en, r.address_bg,
    r.online, r.location_url, v_uid, v_uid, r.capacity, r.participant_visibility, r.obligatory_day,
    case when v_publish then internal.now() else null end)
  returning * into e;

  perform internal.audit_append('event.created', 'event', v_id::text, e.chapter_id, null, 'messages.audit.eventCreated',
    pg_catalog.jsonb_build_object('title', internal.event_title(e)),
    pg_catalog.jsonb_build_object('eventId', v_id, 'published', v_publish), null, false, p_request_id);
  if v_publish then
    perform internal.audit_append('event.published', 'event', v_id::text, e.chapter_id, null, 'messages.audit.eventPublished',
      pg_catalog.jsonb_build_object('title', internal.event_title(e)), pg_catalog.jsonb_build_object('eventId', v_id));
    perform internal.notify_users(internal.event_audience(v_id), 'events', 'messages.notifications.eventPublished',
      internal.event_notify_params(e), internal.event_link(v_id), v_uid, 'event.published:' || v_id::text);
  end if;
  return internal.event_json(e, true);
end $$;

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
      capacity = r.capacity, participant_visibility = r.participant_visibility, obligatory_day = v_obligatory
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
