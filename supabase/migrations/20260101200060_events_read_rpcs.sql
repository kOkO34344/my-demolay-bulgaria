-- Events read RPCs: SECURITY DEFINER with an explicit gate (app.can_view_event_row, the exact predicate
-- of the events policy) and exact-key camelCase builders. Participants and attendance return person_ref
-- only (no e-mail, username or phone).

-- list_events(p_query): {items, total}. Keys: month (YYYY-MM, Europe/Sofia), when (upcoming|past|all),
-- scope, chapterId, category, status, search, mine, limit (default 50, at most 100), offset.
create function public.list_events(p_query jsonb default '{}') returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid;
  q jsonb := coalesce(p_query, '{}'::jsonb);
  v_month text := nullif(q ->> 'month', '');
  v_when text := coalesce(nullif(q ->> 'when', ''), 'all');
  v_scope text := nullif(q ->> 'scope', 'all');
  v_chapter uuid := internal.try_uuid(q ->> 'chapterId');
  v_category text := nullif(q ->> 'category', 'all');
  v_status text := nullif(q ->> 'status', 'all');
  v_search text := nullif(btrim(coalesce(q ->> 'search', '')), '');
  v_mine boolean := coalesce((q ->> 'mine') = 'true', false);
  v_limit int;
  v_offset int;
  v_now timestamptz := internal.now();
begin
  v_uid := internal.events_actor();
  if pg_catalog.jsonb_typeof(q) <> 'object' then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('query', 'object'));
  end if;
  if v_month is not null and v_month !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    perform internal.raise_validation('validation.invalidDate', pg_catalog.jsonb_build_object('month', 'validation.invalidDate'));
  end if;
  if v_when not in ('upcoming', 'past', 'all') then
    perform internal.raise_validation('validation.selectOption', pg_catalog.jsonb_build_object('when', 'validation.selectOption'));
  end if;
  if q ->> 'chapterId' is not null and v_chapter is null then
    perform internal.raise_validation('validation.selectOption', pg_catalog.jsonb_build_object('chapterId', 'validation.selectOption'));
  end if;
  v_limit := least(greatest(case when (q ->> 'limit') ~ '^\d{1,6}$' then (q ->> 'limit')::int else 50 end, 1), 100);
  v_offset := case when (q ->> 'offset') ~ '^\d{1,9}$' then (q ->> 'offset')::int else 0 end;

  return (
    with visible as (
      select e.* from public.events e
       where app.can_view_event_row(e.status, e.chapter_id)
         and (v_month is null or pg_catalog.to_char(e.starts_at at time zone 'Europe/Sofia', 'YYYY-MM') = v_month)
         and (v_when = 'all' or (v_when = 'upcoming' and e.ends_at > v_now) or (v_when = 'past' and e.ends_at <= v_now))
         and (v_scope is null or e.scope = v_scope)
         and (v_chapter is null or e.chapter_id = v_chapter)
         and (v_category is null or e.category = v_category)
         and (v_status is null or e.status = v_status)
         and (v_search is null or pg_catalog.strpos(pg_catalog.lower(e.title_en || ' ' || e.title_bg || ' ' || e.summary_en || ' ' || e.summary_bg),
                                                    pg_catalog.lower(v_search)) > 0)
         and (not v_mine or e.organizer_id = v_uid
              or exists (select 1 from public.rsvps r where r.event_id = e.id and r.user_id = v_uid and r.status in ('going', 'maybe')))
    ), page as (
      select v.* from visible v order by v.starts_at, v.id limit v_limit offset v_offset
    )
    select pg_catalog.jsonb_build_object(
      'items', coalesce((select pg_catalog.jsonb_agg(internal.event_json(p, false) order by p.starts_at, p.id) from page p), '[]'::jsonb),
      'total', (select count(*) from visible))
  );
end $$;

create function public.get_event(p_event_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid;
begin
  v_uid := internal.events_actor();
  return internal.event_json(internal.event_load(p_event_id, false), true);
end $$;

-- Participant list. Gate: event.participants.read in scope, or a 'members' list for a non-parent who can
-- read the event (parents get PT403 unless they hold the permission). Organizers see not_going too.
create function public.event_participants(p_event_id uuid) returns setof jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid;
  e public.events;
  v_organizer boolean;
  v_type text;
begin
  v_uid := internal.events_actor();
  e := internal.event_load(p_event_id, false);
  v_organizer := app.can_obj('event.participants.read', e.chapter_id);
  if not v_organizer then
    select m.member_type into v_type from public.members m where m.user_id = v_uid;
    if e.participant_visibility <> 'members' or v_type = 'parent' then
      perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
    end if;
  end if;
  return query
    select pg_catalog.jsonb_build_object('person', internal.person_ref(r.user_id), 'chapterId', m.chapter_id,
             'status', r.status, 'respondedAt', internal.iso(r.responded_at))
      from public.rsvps r
      join public.members m on m.user_id = r.user_id
     where r.event_id = p_event_id and m.status = 'active'
       and (v_organizer or r.status in ('going', 'maybe'))
     order by case r.status when 'going' then 0 when 'maybe' then 1 else 2 end, r.responded_at, r.user_id;
end $$;

-- Attendance sheet: every eligible person with their RSVP and recorded attendance. Gate: attendance.read.
create function public.event_attendance_sheet(p_event_id uuid) returns setof jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid;
  e public.events;
begin
  v_uid := internal.events_actor();
  e := internal.event_load(p_event_id, false);
  if not app.can_obj('attendance.read', e.chapter_id) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  return query
    select pg_catalog.jsonb_build_object('person', internal.person_ref(m.user_id), 'chapterId', m.chapter_id, 'rsvp', r.status,
             'record', case when a.user_id is null then null else pg_catalog.jsonb_build_object(
               'id', a.event_id::text || ':' || a.user_id::text, 'eventId', a.event_id, 'userId', a.user_id,
               'status', a.status, 'recordedBy', a.recorded_by, 'recordedAt', internal.iso(a.recorded_at)) end)
      from internal.event_eligible_attendees(p_event_id) u(uid)
      join public.members m on m.user_id = u.uid
      left join public.rsvps r on r.event_id = p_event_id and r.user_id = m.user_id
      left join public.attendance a on a.event_id = p_event_id and a.user_id = m.user_id
     order by case r.status when 'going' then 0 when 'maybe' then 1 when 'not_going' then 2 else 3 end, m.display_name_en, m.user_id;
end $$;

revoke all on function public.list_events(jsonb), public.get_event(uuid), public.event_participants(uuid),
  public.event_attendance_sheet(uuid) from public, anon;
grant execute on function public.list_events(jsonb), public.get_event(uuid), public.event_participants(uuid),
  public.event_attendance_sheet(uuid) to authenticated;
