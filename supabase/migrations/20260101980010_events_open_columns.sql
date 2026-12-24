-- M2i.1 (band 98): open event creation and placeholder events, part 1: the columns, the fill log and the triggers.
--
--  * public.events gains open_added (a member added the event, no approval), needs_details (an imported placeholder that a chapter
--    officer still has to fill in) and revision (a counter that moves on every content change, the token of the "first to save
--    wins" rule). An event is never both at once.
--  * public.event_fills records who filled or dismissed a placeholder. It has forced RLS and no grant at all: only definer code
--    reads it, so the person is never exposed (the second editor is told the time only).
--  * internal.events_revision_bump moves revision on content changes (never on an RSVP, which does not touch events).
--  * internal.event_notes_open_denorm: for an open-added event the creator is also the organizer, and the organizer policy of
--    event_notes would let that creator read the managers' notes. The new trigger leaves event_organizer_id null for such events.

alter table public.events
  add column open_added boolean not null default false,
  add column needs_details boolean not null default false,
  add column revision int not null default 1,
  add constraint events_open_or_placeholder check (not (open_added and needs_details));
comment on column public.events.open_added is 'True when an ordinary member of the chapter added the event through add_event (published at once, no approval).';
comment on column public.events.needs_details is 'True for an imported placeholder that a chapter officer has to fill in. Cleared by fill_event_details or dismiss_event_placeholder.';
comment on column public.events.revision is 'Moves on every content change; fill_event_details and dismiss_event_placeholder compare it to the revision the client saw.';
create index events_needs_details_idx on public.events (chapter_id, starts_at) where needs_details;

create table public.event_fills (
  event_id  uuid primary key references public.events (id) on delete restrict,
  filled_by uuid not null references public.members (user_id) on delete restrict,
  filled_at timestamptz not null,
  kind      text not null check (kind in ('filled', 'dismissed'))
);
create index event_fills_filled_by_idx on public.event_fills (filled_by);
comment on table public.event_fills is 'Who filled or dismissed a placeholder event. Definer code only (no grant, forced RLS): the person is never shown to the other officers.';
alter table public.event_fills enable row level security;
alter table public.event_fills force row level security;
revoke all on public.event_fills from public, anon, authenticated;

create function internal.events_revision_bump() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (new.title_en, new.title_bg, new.summary_en, new.summary_bg, new.description_en, new.description_bg,
      new.starts_at, new.ends_at, new.registration_deadline, new.location_name_en, new.location_name_bg,
      new.address_en, new.address_bg, new.online, new.location_url, new.category, new.status, new.capacity, new.needs_details)
     is distinct from
     (old.title_en, old.title_bg, old.summary_en, old.summary_bg, old.description_en, old.description_bg,
      old.starts_at, old.ends_at, old.registration_deadline, old.location_name_en, old.location_name_bg,
      old.address_en, old.address_bg, old.online, old.location_url, old.category, old.status, old.capacity, old.needs_details) then
    new.revision := old.revision + 1;
  end if;
  return new;
end $$;
create trigger events_revision_bump before update on public.events
  for each row execute function internal.events_revision_bump();

create function internal.event_notes_open_denorm() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.events e where e.id = new.event_id and e.open_added) then
    new.event_organizer_id := null;
  end if;
  return new;
end $$;
-- fires after event_notes_denorm (alphabetical order of before-row triggers)
create trigger event_notes_denorm_open before insert on public.event_notes
  for each row execute function internal.event_notes_open_denorm();

revoke all on function internal.events_revision_bump(), internal.event_notes_open_denorm() from public, anon, authenticated;
