-- Helpdesk (M2b.6, band 70): tickets and their append-only messages. Owned by the M2b database item.
--
-- Both tables: RLS enabled and forced, SELECT only for authenticated (policies in …700030), nothing for
-- anon. Every write goes through the RPCs in …700040 (definer functions) that audit in the same
-- transaction; the commit-time guard is registered in …700020.
--
-- helpdesk_messages.ticket_requester_id is the requester of the ticket, copied by a trigger, so the row
-- policy for the requester needs no join and no per-row helper. message_count and last_side on the ticket
-- are written by the RPCs together with the message (and by the seed).

create table public.helpdesk_tickets (
  id            uuid primary key default pg_catalog.gen_random_uuid(),
  requester_id  uuid not null references public.members (user_id) on delete restrict,
  chapter_id    uuid references public.chapters (id) on delete restrict,   -- the requester's home chapter at creation
  category      text not null check (category in ('account', 'data', 'event', 'content', 'technical', 'other')),
  subject       text not null check (char_length(subject) between 1 and 120),
  status        text not null default 'open' check (status in ('open', 'answered', 'closed')),
  message_count int not null default 0 check (message_count between 0 and 50),
  last_side     text check (last_side in ('requester', 'staff')),
  created_at    timestamptz not null default internal.now(),
  updated_at    timestamptz not null default internal.now(),
  closed_at     timestamptz,
  constraint helpdesk_tickets_closed_consistent check ((status = 'closed') = (closed_at is not null))
);
comment on table public.helpdesk_tickets is 'PII: helpdesk tickets (subject, who raised it). Writes only through the helpdesk RPCs.';
create index helpdesk_tickets_requester_idx on public.helpdesk_tickets (requester_id);
create index helpdesk_tickets_chapter_idx on public.helpdesk_tickets (chapter_id);
create index helpdesk_tickets_status_updated_idx on public.helpdesk_tickets (status, updated_at);

create trigger helpdesk_tickets_touch before update on public.helpdesk_tickets
  for each row execute function internal.touch_updated_at();

create table public.helpdesk_messages (
  id                  uuid primary key default pg_catalog.gen_random_uuid(),
  ticket_id           uuid not null references public.helpdesk_tickets (id) on delete cascade,
  ticket_requester_id uuid not null,   -- denormalised by helpdesk_messages_requester (RLS without a helper)
  author_id           uuid not null references public.members (user_id) on delete restrict,
  side                text not null check (side in ('requester', 'staff')),
  body                text not null check (char_length(body) between 1 and 2000),
  created_at          timestamptz not null default internal.now(),
  seq                 bigint generated always as identity   -- stable order inside one transaction
);
comment on table public.helpdesk_messages is 'PII: helpdesk messages (free text written by members and staff). Append-only.';
create index helpdesk_messages_ticket_idx on public.helpdesk_messages (ticket_id, created_at, seq);
create index helpdesk_messages_requester_idx on public.helpdesk_messages (ticket_requester_id);
create index helpdesk_messages_author_idx on public.helpdesk_messages (author_id);

create function internal.helpdesk_message_requester() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  select t.requester_id into new.ticket_requester_id from public.helpdesk_tickets t where t.id = new.ticket_id;
  return new;
end $$;
revoke all on function internal.helpdesk_message_requester() from public, anon, authenticated;

create trigger helpdesk_messages_requester before insert on public.helpdesk_messages
  for each row execute function internal.helpdesk_message_requester();
create trigger helpdesk_messages_no_update before update or delete on public.helpdesk_messages
  for each row execute function internal.deny_mutation();
create trigger helpdesk_messages_no_truncate before truncate on public.helpdesk_messages
  for each statement execute function internal.deny_mutation();

alter table public.helpdesk_tickets enable row level security;
alter table public.helpdesk_tickets force row level security;
alter table public.helpdesk_messages enable row level security;
alter table public.helpdesk_messages force row level security;

grant select (id, requester_id, chapter_id, category, subject, status, message_count, last_side, created_at, updated_at, closed_at)
  on public.helpdesk_tickets to authenticated;
grant select (id, ticket_id, ticket_requester_id, author_id, side, body, created_at)
  on public.helpdesk_messages to authenticated;
