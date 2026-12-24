-- M2i.1: filling in or dismissing a placeholder event, and the prompt query behind the home card.
--  * fill_event_details / dismiss_event_placeholder: the first officer to save wins. Both lock the row, then compare needs_details
--    and the revision the client saw; the write is one conditional update. A later editor gets PT409 alreadyFilled (with the time,
--    never the person) or changedMeanwhile. The person is written to event_fills, which nobody can read through the API.
--  * my_event_prompts: a plain query over needs_details (no stored prompt rows, so nothing to keep in step).

create function public.fill_event_details(p_event_id uuid, p_input jsonb, p_expected_revision int, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid;
  v_replay boolean;
  e public.events;
  r public.events;
  v_n int;
  v_review boolean;
  v_at timestamptz;
begin
  v_uid := internal.events_actor();
  v_replay := internal.audit_replay(v_uid, p_request_id, 'event.details_filled');
  e := internal.event_load(p_event_id, true);
  if not app.can_obj('event.details.fill', e.chapter_id) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if v_replay then
    return internal.event_json(e, true);
  end if;
  if not e.needs_details then
    select f.filled_at into v_at from public.event_fills f where f.event_id = e.id;
    raise exception using errcode = 'PT409', message = 'eventsOpenDb.errors.alreadyFilled',
      detail = pg_catalog.jsonb_build_object('filledAt', internal.iso(v_at))::text;
  end if;
  if p_expected_revision is distinct from e.revision then
    perform internal.raise_conflict('eventsOpenDb.errors.changedMeanwhile');
  end if;

  -- the same checks as a draft; scope, chapter, status, capacity and the deadline are not taken from the input
  if p_input is null or pg_catalog.jsonb_typeof(p_input) <> 'object' then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('input', 'object'));
  end if;
  r := internal.event_parse_input((p_input - 'capacity' - 'registrationDeadline') || pg_catalog.jsonb_build_object(
    'scope', e.scope, 'chapterId', e.chapter_id, 'participantVisibility', e.participant_visibility));
  v_review := app.can_obj('translation.review', e.chapter_id);

  update public.events set
    category = r.category,
    title_en = r.title_en, title_bg = r.title_bg, summary_en = r.summary_en, summary_bg = r.summary_bg,
    description_en = r.description_en, description_bg = r.description_bg,
    translation_status_en = internal.events_translation_state(null, null,
      pg_catalog.jsonb_build_object('title', r.title_en, 'summary', r.summary_en, 'description', r.description_en), v_review),
    translation_status_bg = internal.events_translation_state(null, null,
      pg_catalog.jsonb_build_object('title', r.title_bg, 'summary', r.summary_bg, 'description', r.description_bg), v_review),
    starts_at = r.starts_at, ends_at = r.ends_at,
    location_name_en = r.location_name_en, location_name_bg = r.location_name_bg,
    address_en = r.address_en, address_bg = r.address_bg, online = r.online, location_url = r.location_url,
    date_precision = 'exact', needs_details = false
   where id = e.id and needs_details and revision = p_expected_revision
  returning * into e;
  get diagnostics v_n = row_count;
  if v_n = 0 then
    perform internal.raise_conflict('eventsOpenDb.errors.changedMeanwhile');
  end if;
  insert into public.event_fills (event_id, filled_by, filled_at, kind) values (e.id, v_uid, internal.now(), 'filled');
  perform internal.audit_append('event.details_filled', 'event', e.id::text, e.chapter_id, null, 'messages.audit.eventDetailsFilled', '{}'::jsonb,
    pg_catalog.jsonb_build_object('eventId', e.id, 'chapterId', e.chapter_id), null, false, p_request_id);
  return internal.event_json(e, true);
end $$;

create function public.dismiss_event_placeholder(p_event_id uuid, p_reason text, p_expected_revision int, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid;
  v_replay boolean;
  e public.events;
  v_n int;
  v_at timestamptz;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  v_uid := internal.events_actor();
  v_replay := internal.audit_replay(v_uid, p_request_id, 'event.placeholder_dismissed');
  if char_length(v_reason) < 1 then
    perform internal.raise_validation('validation.required', pg_catalog.jsonb_build_object('reason', 'validation.required'));
  end if;
  if char_length(v_reason) > 500 then
    perform internal.raise_validation('validation.tooLong', pg_catalog.jsonb_build_object('reason', pg_catalog.jsonb_build_object('count', 500)));
  end if;
  e := internal.event_load(p_event_id, true);
  if not app.can_obj('event.details.fill', e.chapter_id) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if v_replay then
    return internal.event_json(e, true);
  end if;
  if not e.needs_details then
    select f.filled_at into v_at from public.event_fills f where f.event_id = e.id;
    raise exception using errcode = 'PT409', message = 'eventsOpenDb.errors.alreadyFilled',
      detail = pg_catalog.jsonb_build_object('filledAt', internal.iso(v_at))::text;
  end if;
  if p_expected_revision is distinct from e.revision then
    perform internal.raise_conflict('eventsOpenDb.errors.changedMeanwhile');
  end if;

  update public.events set status = 'cancelled', cancelled_at = internal.now(), cancelled_reason = v_reason, needs_details = false
   where id = e.id and needs_details and revision = p_expected_revision
  returning * into e;
  get diagnostics v_n = row_count;
  if v_n = 0 then
    perform internal.raise_conflict('eventsOpenDb.errors.changedMeanwhile');
  end if;
  insert into public.event_fills (event_id, filled_by, filled_at, kind) values (e.id, v_uid, internal.now(), 'dismissed');
  perform internal.audit_append('event.placeholder_dismissed', 'event', e.id::text, e.chapter_id, null, 'messages.audit.eventPlaceholderDismissed', '{}'::jsonb,
    pg_catalog.jsonb_build_object('eventId', e.id, 'chapterId', e.chapter_id), null, false, p_request_id);
  return internal.event_json(e, true);
end $$;

-- The home card: upcoming placeholders of the chapters where the caller may fill them in (national placeholders for national
-- holders). Reads only; an empty list (never an error) for everyone without the permission.
create function public.my_event_prompts() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_now timestamptz := internal.now();
  v_chapters uuid[];
  v_all boolean;
  v_national boolean;
begin
  if (select auth.uid()) is null or not app.is_active() then
    return pg_catalog.jsonb_build_object('total', 0, 'items', '[]'::jsonb);
  end if;
  v_chapters := app.chapters_for('event.details.fill');
  v_all := app.holds_all_chapters('event.details.fill');
  v_national := app.holds_national('event.details.fill');
  return (
    with mine as (
      select e.* from public.events e
       where e.needs_details and e.status = 'published' and e.ends_at >= v_now
         and ((e.chapter_id is not null and (v_all or e.chapter_id = any (v_chapters)))
              or (e.chapter_id is null and v_national))
    )
    select pg_catalog.jsonb_build_object(
      'total', (select count(*) from mine),
      'items', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'eventId', p.id, 'chapterId', p.chapter_id, 'scope', p.scope, 'startsAt', internal.iso(p.starts_at),
          'titleBg', p.title_bg, 'titleEn', p.title_en, 'revision', p.revision) order by p.starts_at, p.id)
        from (select m.* from mine m order by m.starts_at, m.id limit 50) p), '[]'::jsonb)));
end $$;
