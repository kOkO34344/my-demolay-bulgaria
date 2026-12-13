-- Events (band 20): events, event_notes, rsvps, attendance and the events_transitions reference table.
-- All writes go through RPCs (…200050): authenticated holds SELECT only, nothing for anon. Rows of
-- events, event_notes and attendance are guarded at commit by internal.require_audit (…200020); rsvps
-- are self-service (like the mock) and exempt. Event rows are never deleted.
-- Denormalized columns event_chapter_id / event_organizer_id let the RLS policies avoid joins and
-- per-row helper calls (same pattern as the assignment tables).

create table public.events (
  id                    uuid primary key default extensions.gen_random_uuid(),
  status                text not null default 'draft' check (status in ('draft', 'published', 'cancelled')),
  scope                 text not null check (scope in ('national', 'chapter')),
  chapter_id            uuid references public.chapters (id) on delete restrict,
  category              text not null check (category in ('meeting', 'ceremony', 'service', 'social', 'education', 'sports', 'conference', 'fundraiser')),
  title_en              text not null default '' check (char_length(title_en) <= 160),
  title_bg              text not null default '' check (char_length(title_bg) <= 160),
  summary_en            text not null default '' check (char_length(summary_en) <= 300),
  summary_bg            text not null default '' check (char_length(summary_bg) <= 300),
  description_en        text not null default '' check (char_length(description_en) <= 20000),
  description_bg        text not null default '' check (char_length(description_bg) <= 20000),
  translation_status_en text not null default 'missing' check (translation_status_en in ('missing', 'needs_review', 'reviewed')),
  translation_status_bg text not null default 'missing' check (translation_status_bg in ('missing', 'needs_review', 'reviewed')),
  starts_at             timestamptz not null,
  ends_at               timestamptz not null,
  registration_deadline timestamptz,
  location_name_en      text not null default '' check (char_length(location_name_en) <= 200),
  location_name_bg      text not null default '' check (char_length(location_name_bg) <= 200),
  address_en            text not null default '' check (char_length(address_en) <= 300),
  address_bg            text not null default '' check (char_length(address_bg) <= 300),
  online                boolean not null default false,
  location_url          text check (location_url is null or (location_url ~ '^https://\S+$' and char_length(location_url) <= 2048)),
  organizer_id          uuid not null references public.members (user_id) on delete restrict,
  created_by            uuid not null references public.members (user_id) on delete restrict,
  capacity              int check (capacity is null or capacity between 1 and 10000),
  participant_visibility text not null default 'organizers' check (participant_visibility in ('members', 'organizers')),
  cancelled_reason      text check (cancelled_reason is null or char_length(cancelled_reason) <= 500),
  cancelled_at          timestamptz,
  published_at          timestamptz,
  image_path            text check (image_path is null or image_path !~* '^(data:|https?:)'),
  created_at            timestamptz not null default internal.now(),
  updated_at            timestamptz not null default internal.now(),
  constraint events_scope_chapter check ((scope = 'national' and chapter_id is null) or (scope = 'chapter' and chapter_id is not null)),
  constraint events_title_present check (title_en <> '' or title_bg <> ''),
  constraint events_ends_after_start check (ends_at > starts_at),
  constraint events_deadline_before_start check (registration_deadline is null or registration_deadline <= starts_at),
  constraint events_online_needs_url check (not online or location_url is not null),
  constraint events_cancelled_fields check ((status = 'cancelled') = (cancelled_at is not null and cancelled_reason is not null)),
  constraint events_published_at check ((status = 'draft') = (published_at is null))
);
create index events_status_starts_idx on public.events (status, starts_at);
create index events_chapter_starts_idx on public.events (chapter_id, starts_at);
create index events_scope_starts_idx on public.events (scope, starts_at);
create index events_organizer_idx on public.events (organizer_id);
create index events_created_by_idx on public.events (created_by);
comment on table public.events is 'Organizational events (national or chapter). Writes only through the events RPCs; rows are never deleted.';

-- Reference data: the only legal status moves. Read by definer code only (no policy, no grant).
create table public.events_transitions (
  from_status text not null check (from_status in ('draft', 'published', 'cancelled')),
  to_status   text not null check (to_status in ('draft', 'published', 'cancelled')),
  primary key (from_status, to_status)
);
insert into public.events_transitions (from_status, to_status) values ('draft', 'published'), ('published', 'cancelled');
comment on table public.events_transitions is 'Reference data: legal event status transitions (draft to published, published to cancelled). Definer code only.';

create table public.event_notes (
  id                 uuid primary key default extensions.gen_random_uuid(),
  event_id           uuid not null references public.events (id) on delete cascade,
  author_id          uuid not null references public.members (user_id) on delete restrict,
  body               text not null check (length(btrim(body)) >= 1),
  created_at         timestamptz not null default internal.now(),
  event_chapter_id   uuid,
  event_organizer_id uuid
);
create index event_notes_event_idx on public.event_notes (event_id, created_at);
create index event_notes_author_idx on public.event_notes (author_id);
create index event_notes_chapter_idx on public.event_notes (event_chapter_id);
create index event_notes_organizer_idx on public.event_notes (event_organizer_id);
comment on table public.event_notes is 'PII: internal organizer notes (append-only). Readable by event managers and the organizer only.';

create table public.rsvps (
  event_id         uuid not null references public.events (id) on delete cascade,
  user_id          uuid not null references public.members (user_id) on delete cascade,
  status           text not null check (status in ('going', 'maybe', 'not_going')),
  responded_at     timestamptz not null default internal.now(),
  event_chapter_id uuid,
  primary key (event_id, user_id)
);
create index rsvps_event_status_idx on public.rsvps (event_id, status);
create index rsvps_user_event_idx on public.rsvps (user_id, event_id);
create index rsvps_chapter_idx on public.rsvps (event_chapter_id);
comment on table public.rsvps is 'PII+MINORS: one reply per member and event. Written only by rsvp_set (self-service, not audited).';

create table public.attendance (
  event_id         uuid not null references public.events (id) on delete cascade,
  user_id          uuid not null references public.members (user_id) on delete restrict,
  status           text not null check (status in ('present', 'absent', 'excused')),
  recorded_by      uuid not null references public.members (user_id) on delete restrict,
  recorded_at      timestamptz not null default internal.now(),
  event_chapter_id uuid,
  primary key (event_id, user_id)
);
create index attendance_user_idx on public.attendance (user_id);
create index attendance_recorded_by_idx on public.attendance (recorded_by);
create index attendance_chapter_idx on public.attendance (event_chapter_id);
comment on table public.attendance is 'PII+MINORS: recorded attendance per member and event. Written only by record_attendance.';

do $$
declare
  t text;
begin
  foreach t in array array['events', 'events_transitions', 'event_notes', 'rsvps', 'attendance'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
  end loop;
end $$;
revoke all on public.events, public.events_transitions, public.event_notes, public.rsvps, public.attendance from public, anon, authenticated;
grant select on public.events, public.event_notes, public.rsvps, public.attendance to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Triggers (definer: they read the events row regardless of the caller)
-- ---------------------------------------------------------------------------------------------
create trigger events_touch before update on public.events
  for each row execute function internal.touch_updated_at();

-- Only the transitions listed in events_transitions are legal.
create function internal.events_transition_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status is distinct from old.status
     and not exists (select 1 from public.events_transitions t where t.from_status = old.status and t.to_status = new.status) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'invalid_transition');
  end if;
  return new;
end $$;
create trigger events_transition_guard before update on public.events
  for each row execute function internal.events_transition_guard();

-- Denormalizes the event chapter (and organizer for notes) so policies need no join.
create function internal.event_child_denorm() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'event_notes' then
    select e.chapter_id, e.organizer_id into new.event_chapter_id, new.event_organizer_id from public.events e where e.id = new.event_id;
  else
    select e.chapter_id into new.event_chapter_id from public.events e where e.id = new.event_id;
  end if;
  return new;
end $$;
create trigger event_notes_denorm before insert on public.event_notes
  for each row execute function internal.event_child_denorm();
create trigger rsvps_denorm before insert on public.rsvps
  for each row execute function internal.event_child_denorm();
create trigger attendance_denorm before insert on public.attendance
  for each row execute function internal.event_child_denorm();

-- Notes are append-only. A nested update (pg_trigger_depth() > 1) of event_chapter_id alone is the
-- only allowed change, so a future chapter move can refresh the denormalized column.
create function internal.event_notes_immutable() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and pg_catalog.pg_trigger_depth() > 1
     and (pg_catalog.to_jsonb(new) - 'event_chapter_id') = (pg_catalog.to_jsonb(old) - 'event_chapter_id') then
    return new;
  end if;
  raise exception using errcode = 'PT403', message = 'dbCore.errors.forbidden', hint = 'immutable';
end $$;
create trigger event_notes_no_update before update on public.event_notes
  for each row execute function internal.event_notes_immutable();
create trigger event_notes_no_delete before delete on public.event_notes
  for each row execute function internal.deny_mutation();

-- Second line of defence for RSVP overbooking: the events row is locked (the same lock rsvp_set,
-- set_event_capacity and update_event take) and the other going replies are counted under it.
create function internal.rsvps_capacity_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_capacity int;
begin
  if new.status = 'going' and (tg_op = 'INSERT' or old.status is distinct from 'going') then
    select e.capacity into v_capacity from public.events e where e.id = new.event_id for update;
    if v_capacity is not null
       and (select count(*) from public.rsvps r where r.event_id = new.event_id and r.status = 'going' and r.user_id <> new.user_id) >= v_capacity then
      perform internal.raise_conflict('messages.errors.eventFull');
    end if;
  end if;
  return new;
end $$;
create trigger rsvps_capacity_guard before insert or update of status on public.rsvps
  for each row execute function internal.rsvps_capacity_guard();

-- Attendance only exists for published events that have started.
create function internal.attendance_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  e record;
begin
  select ev.status, ev.starts_at into e from public.events ev where ev.id = new.event_id;
  if e.status is distinct from 'published' then
    perform internal.raise_conflict('eventsDb.errors.invalidTransition');
  end if;
  if e.starts_at > internal.now() then
    perform internal.raise_conflict('messages.errors.attendanceNotStarted');
  end if;
  return new;
end $$;
create trigger attendance_guard before insert or update on public.attendance
  for each row execute function internal.attendance_guard();

revoke all on function internal.events_transition_guard(), internal.event_child_denorm(), internal.event_notes_immutable(),
  internal.rsvps_capacity_guard(), internal.attendance_guard() from public, anon, authenticated;
