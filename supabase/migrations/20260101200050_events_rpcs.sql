-- Events RPCs (write side). Pattern of the foundation (see …000020): identity and idempotency, validate,
-- load and lock (PT404 when the caller cannot read the event, before any permission check), authorize
-- with app.can_obj, state machine, write, audit in the same transaction, notify, return the EventView.
-- Replay (same actor, same request id, same action): steps up to authorization still run, nothing is
-- written and a freshly built DTO is returned. No RPC takes a caller uid.
-- Error keys: messages.errors.* and messages.validation.* are reused from the app; the new ones live in
-- the eventsDb fragment.

-- Identity gate shared by every events RPC: PT401 without a session, PT403 account_inactive otherwise.
create function internal.events_actor() returns uuid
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
  return v_uid;
end $$;

-- Loads an event the caller can read (PT404 otherwise, the existence mask); p_lock takes the row lock
-- that rsvp_set, set_event_capacity, update_event and the rsvps trigger all share. The lock is taken
-- only after the visibility check, so a caller cannot lock events they cannot see.
create function internal.event_load(p_event_id uuid, p_lock boolean default false) returns public.events
language plpgsql security definer set search_path = '' as $$
declare
  e public.events;
begin
  select * into e from public.events where id = p_event_id;
  if not found or not app.can_view_event_row(e.status, e.chapter_id) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if p_lock then
    select * into e from public.events where id = p_event_id for update;
  end if;
  return e;
end $$;

-- ---------------------------------------------------------------------------------------------
-- create_event
-- ---------------------------------------------------------------------------------------------
create function public.create_event(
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
    participant_visibility, published_at)
  values (v_id, case when v_publish then 'published' else 'draft' end, r.scope, r.chapter_id, r.category, r.title_en, r.title_bg,
    r.summary_en, r.summary_bg, r.description_en, r.description_bg, r.translation_status_en, r.translation_status_bg,
    r.starts_at, r.ends_at, r.registration_deadline, r.location_name_en, r.location_name_bg, r.address_en, r.address_bg,
    r.online, r.location_url, v_uid, v_uid, r.capacity, r.participant_visibility,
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

-- ---------------------------------------------------------------------------------------------
-- update_event
-- ---------------------------------------------------------------------------------------------
create function public.update_event(p_event_id uuid, p_input jsonb, p_request_id uuid default null) returns jsonb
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
      case when e.participant_visibility is distinct from r.participant_visibility then 'participantVisibility' end], null);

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
      capacity = r.capacity, participant_visibility = r.participant_visibility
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

-- ---------------------------------------------------------------------------------------------
-- publish_event, cancel_event
-- ---------------------------------------------------------------------------------------------
create function public.publish_event(p_event_id uuid, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid;
  v_replay boolean;
  e public.events;
  v_issues jsonb;
begin
  v_uid := internal.events_actor();
  v_replay := internal.audit_replay(v_uid, p_request_id, 'event.published');
  e := internal.event_load(p_event_id, true);
  if not app.can_obj('event.approve', e.chapter_id) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if not v_replay then
    if e.status <> 'draft' then
      perform internal.raise_conflict('eventsDb.errors.invalidTransition');
    end if;
    v_issues := internal.event_ready_issues(e);
    if v_issues <> '{}'::jsonb then
      perform internal.raise_validation('eventsDb.errors.notReady', v_issues);
    end if;
    update public.events set status = 'published', published_at = internal.now() where id = e.id returning * into e;
    perform internal.audit_append('event.published', 'event', e.id::text, e.chapter_id, null, 'messages.audit.eventPublished',
      pg_catalog.jsonb_build_object('title', internal.event_title(e)), pg_catalog.jsonb_build_object('eventId', e.id),
      null, false, p_request_id);
    perform internal.notify_users(internal.event_audience(e.id), 'events', 'messages.notifications.eventPublished',
      internal.event_notify_params(e), internal.event_link(e.id), v_uid, 'event.published:' || e.id::text);
  end if;
  return internal.event_json(e, true);
end $$;

create function public.cancel_event(p_event_id uuid, p_reason text, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid;
  v_replay boolean;
  e public.events;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  v_uid := internal.events_actor();
  v_replay := internal.audit_replay(v_uid, p_request_id, 'event.cancelled');
  if char_length(v_reason) < 1 then
    perform internal.raise_validation('validation.required', pg_catalog.jsonb_build_object('reason', 'validation.required'));
  end if;
  if char_length(v_reason) > 500 then
    perform internal.raise_validation('validation.tooLong', pg_catalog.jsonb_build_object('reason', pg_catalog.jsonb_build_object('count', 500)));
  end if;
  e := internal.event_load(p_event_id, true);
  if not app.can_obj('event.cancel', e.chapter_id) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if not v_replay then
    if e.status <> 'published' then
      perform internal.raise_conflict('eventsDb.errors.invalidTransition');
    end if;
    update public.events set status = 'cancelled', cancelled_at = internal.now(), cancelled_reason = v_reason
     where id = e.id returning * into e;
    perform internal.audit_append('event.cancelled', 'event', e.id::text, e.chapter_id, null, 'messages.audit.eventCancelled',
      pg_catalog.jsonb_build_object('title', internal.event_title(e), 'reason', v_reason),
      pg_catalog.jsonb_build_object('eventId', e.id), null, false, p_request_id);
    perform internal.notify_users(internal.event_repliers(e.id), 'events', 'messages.notifications.eventCancelled',
      pg_catalog.jsonb_build_object('title', internal.event_title(e), 'reason', v_reason), internal.event_link(e.id), v_uid,
      'event.cancelled:' || e.id::text);
  end if;
  return internal.event_json(e, true);
end $$;

-- ---------------------------------------------------------------------------------------------
-- set_event_capacity, set_participant_visibility, set_event_image
-- ---------------------------------------------------------------------------------------------
create function public.set_event_capacity(p_event_id uuid, p_capacity integer, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid;
  v_replay boolean;
  e public.events;
  v_going int;
  v_old int;
begin
  v_uid := internal.events_actor();
  v_replay := internal.audit_replay(v_uid, p_request_id, 'event.capacity_changed');
  if p_capacity is not null and p_capacity < 1 then
    perform internal.raise_validation('validation.tooSmall', pg_catalog.jsonb_build_object('capacity', pg_catalog.jsonb_build_object('count', 1)));
  end if;
  if p_capacity is not null and p_capacity > 10000 then
    perform internal.raise_validation('validation.tooBig', pg_catalog.jsonb_build_object('capacity', pg_catalog.jsonb_build_object('count', 10000)));
  end if;
  e := internal.event_load(p_event_id, true);
  if not app.can_obj('event.update', e.chapter_id) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if not v_replay then
    if e.status = 'cancelled' then
      perform internal.raise_conflict('eventsDb.errors.invalidTransition');
    end if;
    if p_capacity is distinct from e.capacity then
      select count(*) into v_going from public.rsvps x where x.event_id = e.id and x.status = 'going';
      if p_capacity is not null and p_capacity < v_going then
        perform internal.raise_validation('messages.validation.capacityBelowGoing',
          pg_catalog.jsonb_build_object('capacity', pg_catalog.jsonb_build_object('count', v_going)));
      end if;
      v_old := e.capacity;
      update public.events set capacity = p_capacity where id = e.id returning * into e;
      perform internal.audit_append('event.capacity_changed', 'event', e.id::text, e.chapter_id, null,
        case when p_capacity is null then 'messages.audit.eventCapacityUnlimited' else 'messages.audit.eventCapacityChanged' end,
        pg_catalog.jsonb_build_object('title', internal.event_title(e), 'capacity', p_capacity),
        pg_catalog.jsonb_build_object('from', v_old, 'to', p_capacity), null, false, p_request_id);
    end if;
  end if;
  return internal.event_json(e, true);
end $$;

create function public.set_participant_visibility(p_event_id uuid, p_visibility text, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid;
  v_replay boolean;
  e public.events;
  v_old text;
begin
  v_uid := internal.events_actor();
  v_replay := internal.audit_replay(v_uid, p_request_id, 'event.visibility_changed');
  if p_visibility is null or p_visibility not in ('members', 'organizers') then
    perform internal.raise_validation('validation.selectOption', pg_catalog.jsonb_build_object('visibility', 'validation.selectOption'));
  end if;
  e := internal.event_load(p_event_id, true);
  if not app.can_obj('event.update', e.chapter_id) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if not v_replay then
    if e.status = 'cancelled' then
      perform internal.raise_conflict('eventsDb.errors.invalidTransition');
    end if;
    if p_visibility <> e.participant_visibility then
      v_old := e.participant_visibility;
      update public.events set participant_visibility = p_visibility where id = e.id returning * into e;
      perform internal.audit_append('event.visibility_changed', 'event', e.id::text, e.chapter_id, null,
        'messages.audit.eventVisibilityChanged',
        pg_catalog.jsonb_build_object('title', internal.event_title(e), 'visibility',
          case p_visibility when 'members' then internal.loc('all members', 'всички членове')
                            else internal.loc('organizers only', 'само организаторите') end),
        pg_catalog.jsonb_build_object('from', v_old, 'to', p_visibility), null, false, p_request_id);
    end if;
  end if;
  return internal.event_json(e, true);
end $$;

-- The image is a storage key (bucket event-images), never a URL or a data URI. A null path removes it.
create function public.set_event_image(p_event_id uuid, p_path text, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid;
  v_replay boolean;
  e public.events;
begin
  v_uid := internal.events_actor();
  v_replay := internal.audit_replay(v_uid, p_request_id, 'event.updated');
  if p_path is not null and p_path !~ ('^events/' || p_event_id::text || '/[^/]+\.(webp|jpg|png)$') then
    perform internal.raise_validation('eventsDb.errors.invalidImagePath', pg_catalog.jsonb_build_object('path', 'eventsDb.errors.invalidImagePath'));
  end if;
  e := internal.event_load(p_event_id, true);
  if not app.can_obj('event.update', e.chapter_id) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if not v_replay then
    if e.status = 'cancelled' then
      perform internal.raise_conflict('eventsDb.errors.invalidTransition');
    end if;
    update public.events set image_path = p_path where id = e.id returning * into e;
    perform internal.audit_append('event.updated', 'event', e.id::text, e.chapter_id, null, 'messages.audit.eventUpdated',
      pg_catalog.jsonb_build_object('title', internal.event_title(e)),
      pg_catalog.jsonb_build_object('eventId', e.id, 'fields', '["image"]'::jsonb), null, false, p_request_id);
  end if;
  return internal.event_json(e, true);
end $$;

-- ---------------------------------------------------------------------------------------------
-- rsvp_set: self-service, not audited, no request id. Returns {status, totals}.
-- ---------------------------------------------------------------------------------------------
create function public.rsvp_set(p_event_id uuid, p_status text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid;
  e public.events;
  v_current text;
  v_others int;
  v_now timestamptz := internal.now();
begin
  v_uid := internal.events_actor();
  if p_status is null or p_status not in ('going', 'maybe', 'not_going') then
    perform internal.raise_validation('validation.selectOption', pg_catalog.jsonb_build_object('status', 'validation.selectOption'));
  end if;
  e := internal.event_load(p_event_id, false);
  if not app.can('event.rsvp', pg_catalog.jsonb_build_object('ownerId', v_uid)) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  -- the lock shared with capacity changes and the rsvps trigger; the count below runs inside it
  select * into e from public.events where id = p_event_id for update;
  if e.status = 'draft' then
    perform internal.raise_conflict('messages.errors.eventNotPublished');
  end if;
  if e.status = 'cancelled' then
    perform internal.raise_conflict('messages.errors.eventCancelled');
  end if;
  if v_now >= e.starts_at then
    perform internal.raise_conflict('messages.errors.eventPast');
  end if;
  if v_now >= least(coalesce(e.registration_deadline, e.starts_at), e.starts_at) then
    perform internal.raise_conflict('messages.errors.registrationClosed');
  end if;
  select r.status into v_current from public.rsvps r where r.event_id = e.id and r.user_id = v_uid;
  if p_status = 'going' and v_current is distinct from 'going' and e.capacity is not null then
    select count(*) into v_others from public.rsvps r where r.event_id = e.id and r.status = 'going' and r.user_id <> v_uid;
    if v_others >= e.capacity then
      perform internal.raise_conflict('messages.errors.eventFull');
    end if;
  end if;
  insert into public.rsvps (event_id, user_id, status, responded_at) values (e.id, v_uid, p_status, v_now)
  on conflict (event_id, user_id) do update
     set status = excluded.status,
         responded_at = case when public.rsvps.status = excluded.status then public.rsvps.responded_at else excluded.responded_at end;
  return pg_catalog.jsonb_build_object('status', p_status, 'totals', internal.event_totals(e.id));
end $$;

-- ---------------------------------------------------------------------------------------------
-- record_attendance: the whole batch is atomic; every user must be eligible for this event.
-- ---------------------------------------------------------------------------------------------
create function public.record_attendance(p_event_id uuid, p_records jsonb, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid;
  v_replay boolean;
  e public.events;
  v_item jsonb;
  v_user uuid;
  v_status text;
  v_users uuid[] := '{}';
  v_statuses text[] := '{}';
  i int;
  v_now timestamptz := internal.now();
  v_present int;
  v_absent int;
  v_excused int;
begin
  v_uid := internal.events_actor();
  v_replay := internal.audit_replay(v_uid, p_request_id, 'attendance.recorded');
  if p_records is null or pg_catalog.jsonb_typeof(p_records) <> 'array'
     or pg_catalog.jsonb_array_length(p_records) < 1 or pg_catalog.jsonb_array_length(p_records) > 1000 then
    perform internal.raise_validation('validation.selectOption', pg_catalog.jsonb_build_object('records', 'validation.selectOption'));
  end if;
  for v_item in select x from pg_catalog.jsonb_array_elements(p_records) x loop
    v_user := internal.try_uuid(v_item ->> 'userId');
    v_status := v_item ->> 'status';
    if v_user is null or v_status is null or v_status not in ('present', 'absent', 'excused') then
      perform internal.raise_validation('validation.selectOption', pg_catalog.jsonb_build_object('records', 'validation.selectOption'));
    end if;
    i := pg_catalog.array_position(v_users, v_user);
    if i is null then
      v_users := v_users || v_user;
      v_statuses := v_statuses || v_status;
    else
      v_statuses[i] := v_status;
    end if;
  end loop;
  e := internal.event_load(p_event_id, true);
  if not app.can_obj('attendance.manage', e.chapter_id) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if not v_replay then
    if e.status <> 'published' then
      perform internal.raise_conflict('eventsDb.errors.invalidTransition');
    end if;
    if e.starts_at > v_now then
      perform internal.raise_conflict('messages.errors.attendanceNotStarted');
    end if;
    if exists (select 1 from unnest(v_users) u where u not in (select internal.event_eligible_attendees(e.id))) then
      perform internal.raise_validation('messages.errors.attendanceNotEligible', pg_catalog.jsonb_build_object('records', 'messages.errors.attendanceNotEligible'));
    end if;
    insert into public.attendance (event_id, user_id, status, recorded_by, recorded_at)
    select e.id, t.u, t.s, v_uid, v_now from unnest(v_users, v_statuses) as t(u, s)
    on conflict (event_id, user_id) do update
       set status = excluded.status, recorded_by = excluded.recorded_by, recorded_at = excluded.recorded_at;
    select count(*) filter (where s = 'present'), count(*) filter (where s = 'absent'), count(*) filter (where s = 'excused')
      into v_present, v_absent, v_excused from unnest(v_statuses) s;
    perform internal.audit_append('attendance.recorded', 'event', e.id::text, e.chapter_id, null, 'messages.audit.attendanceRecorded',
      pg_catalog.jsonb_build_object('title', internal.event_title(e), 'count', cardinality(v_users)),
      pg_catalog.jsonb_build_object('count', cardinality(v_users), 'present', v_present, 'absent', v_absent, 'excused', v_excused),
      null, false, p_request_id);
  end if;
  return internal.event_json(e, true);
end $$;

-- ---------------------------------------------------------------------------------------------
-- add_event_note: append-only organizer note; the audit row never holds the text.
-- ---------------------------------------------------------------------------------------------
create function public.add_event_note(p_event_id uuid, p_body text, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid;
  v_replay boolean;
  e public.events;
  n public.event_notes;
  v_body text := btrim(coalesce(p_body, ''));
  v_note uuid;
begin
  v_uid := internal.events_actor();
  v_replay := internal.audit_replay(v_uid, p_request_id, 'event.note_added');
  if char_length(v_body) < 1 then
    perform internal.raise_validation('validation.required', pg_catalog.jsonb_build_object('body', 'validation.required'));
  end if;
  if char_length(v_body) > app.limit('EVENT_NOTE_MAX') then
    perform internal.raise_validation('validation.tooLong', pg_catalog.jsonb_build_object('body', pg_catalog.jsonb_build_object('count', app.limit('EVENT_NOTE_MAX'))));
  end if;
  e := internal.event_load(p_event_id, true);
  if not app.can_obj('event.update', e.chapter_id) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if v_replay then
    select (a.metadata ->> 'noteId')::uuid into v_note from public.audit_log a where a.actor_id = v_uid and a.request_id = p_request_id;
    select * into n from public.event_notes where id = v_note;
  else
    if e.status = 'cancelled' then
      perform internal.raise_conflict('eventsDb.errors.invalidTransition');
    end if;
    insert into public.event_notes (event_id, author_id, body) values (e.id, v_uid, v_body) returning * into n;
    perform internal.audit_append('event.note_added', 'event', e.id::text, e.chapter_id, null, 'messages.audit.eventNoteAdded',
      pg_catalog.jsonb_build_object('title', internal.event_title(e)),
      pg_catalog.jsonb_build_object('eventId', e.id, 'noteId', n.id,
        'count', (select count(*) from public.event_notes x where x.event_id = e.id)), null, false, p_request_id);
  end if;
  return pg_catalog.jsonb_build_object('id', n.id, 'authorId', n.author_id, 'body', n.body, 'createdAt', internal.iso(n.created_at));
end $$;

-- ---------------------------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------------------------
revoke all on function internal.events_actor(), internal.event_load(uuid, boolean) from public, anon, authenticated;
revoke all on function public.create_event(jsonb, boolean, uuid, uuid), public.update_event(uuid, jsonb, uuid),
  public.publish_event(uuid, uuid), public.cancel_event(uuid, text, uuid), public.set_event_capacity(uuid, integer, uuid),
  public.set_participant_visibility(uuid, text, uuid), public.set_event_image(uuid, text, uuid), public.rsvp_set(uuid, text),
  public.record_attendance(uuid, jsonb, uuid), public.add_event_note(uuid, text, uuid) from public, anon;
grant execute on function public.create_event(jsonb, boolean, uuid, uuid), public.update_event(uuid, jsonb, uuid),
  public.publish_event(uuid, uuid), public.cancel_event(uuid, text, uuid), public.set_event_capacity(uuid, integer, uuid),
  public.set_participant_visibility(uuid, text, uuid), public.set_event_image(uuid, text, uuid), public.rsvp_set(uuid, text),
  public.record_attendance(uuid, jsonb, uuid), public.add_event_note(uuid, text, uuid) to authenticated;
