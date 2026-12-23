-- M2i.1: the creator paths of update_event and cancel_event. Both are copied from their latest definitions
-- (update_event: 20260101930310_events_precision_on_edit.sql; cancel_event: 20260101200050_events_rpcs.sql) and changed only by:
--  * update_event: the permission test is event.update OR (the event is open_added, the caller created it and still holds
--    event.add in its chapter); a creator who is not a manager cannot move the event, change its participant-list setting or its
--    obligatory-day tag (both are kept); the both-languages readiness rule of a published event is skipped for open_added events
--    and placeholders (and for events a fill has completed), because one language is enough for them;
--  * cancel_event: event.cancel OR the same creator clause (a reason is required, as before; event.approve is not consulted).
--  * both: the notification to people who replied carries no actor for a member-added event (the actor id would reach the client
--    in the notification and name the creator).
-- The transition table, translation states, the material-change notification, audit rows and replay are unchanged.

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
  v_manager boolean;
  v_lenient boolean;
begin
  v_uid := internal.events_actor();
  v_replay := internal.audit_replay(v_uid, p_request_id, 'event.updated');
  r := internal.event_parse_input(p_input);
  e := internal.event_load(p_event_id, true);
  -- managers (event.update) edit any event; the creator of a member-added event edits their own while they may still add events
  v_manager := app.can_obj('event.update', e.chapter_id);
  if not (v_manager or (e.open_added and e.created_by = v_uid and app.can_obj('event.add', e.chapter_id))) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if not v_replay then
    if e.status = 'cancelled' then
      perform internal.raise_conflict('eventsDb.errors.invalidTransition');
    end if;
    v_moved := r.scope is distinct from e.scope or r.chapter_id is distinct from e.chapter_id;
    -- a creator who is not a manager changes neither the place of the event nor who may see its participant list
    if not v_manager then
      if v_moved then
        perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
      end if;
      r.participant_visibility := e.participant_visibility;
    end if;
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
    -- member-added events and placeholders need a title in one language only (like add_event), so they are not held to the
    -- both-languages rule of a published event on later edits
    v_lenient := e.open_added or e.needs_details or exists (select 1 from public.event_fills f where f.event_id = e.id);
    if e.status = 'published' and not v_lenient then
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
    v_obligatory := case when p_input ? 'obligatoryDay' and v_manager then r.obligatory_day else e.obligatory_day end;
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
        pg_catalog.jsonb_build_object('title', internal.event_title(r)), internal.event_link(e.id),
        case when e.open_added then null else v_uid end);
    end if;
  else
    select * into r from public.events where id = e.id;
  end if;
  return internal.event_json(r, true);
end $$;

create or replace function public.cancel_event(p_event_id uuid, p_reason text, p_request_id uuid default null) returns jsonb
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
  if not (app.can_obj('event.cancel', e.chapter_id)
          or (e.open_added and e.created_by = v_uid and app.can_obj('event.add', e.chapter_id))) then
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
      pg_catalog.jsonb_build_object('title', internal.event_title(e), 'reason', v_reason), internal.event_link(e.id),
      case when e.open_added then null else v_uid end,
      'event.cancelled:' || e.id::text);
  end if;
  return internal.event_json(e, true);
end $$;
