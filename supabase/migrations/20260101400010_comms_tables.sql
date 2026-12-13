-- Comms: notification_broadcasts (the log of officer broadcasts). Owned by comms-audit (M3.4).
-- notifications, notification_prefs, email_outbox and notify_users belong to the foundation
-- (…000090_notify.sql); this item adds only the broadcast log and the RPCs around it.
--
-- Reads go through RPCs. The select policy below is the access rule for the table (sender, or a
-- reader of the audit trail for the chapter, or national audit readers); the table grant to
-- authenticated is deliberately NOT given in M3, so the foundation's "exact set of readable objects"
-- lint stays true. Adding `grant select on public.notification_broadcasts to authenticated` is the
-- only change needed if a later item reads the table directly.

create table public.notification_broadcasts (
  id              uuid primary key default extensions.gen_random_uuid(),
  request_id      uuid not null,
  sent_by         uuid not null,
  scope           text not null check (scope in ('chapter', 'national')),
  chapter_id      uuid references public.chapters (id),
  category        text not null check (category in ('announcements', 'events', 'resources', 'chapter')),
  title           jsonb not null,
  body            jsonb not null,
  link            jsonb,
  recipient_count int not null default 0 check (recipient_count >= 0),
  email_count     int not null default 0 check (email_count >= 0),
  created_at      timestamptz not null default internal.now(),
  unique (sent_by, request_id),
  check ((scope = 'chapter') = (chapter_id is not null))
);
comment on table public.notification_broadcasts is 'PII: log of officer broadcasts (bilingual title and body, counts). Written only by notification_broadcast.';

create index notification_broadcasts_chapter_idx on public.notification_broadcasts (chapter_id);
create index notification_broadcasts_sent_by_idx on public.notification_broadcasts (sent_by);
create index notification_broadcasts_created_idx on public.notification_broadcasts (created_at desc);

alter table public.notification_broadcasts enable row level security;
alter table public.notification_broadcasts force row level security;

create policy notification_broadcasts_select_scope on public.notification_broadcasts for select to authenticated
  using (
    (sent_by = (select auth.uid()) and (select app.is_active()))
    or (scope = 'chapter' and chapter_id = any ((select app.chapters_for('audit.read.chapter'))::uuid[]))
    or (select app.holds_national('audit.read.national')) );

select internal.register_require_audit('public.notification_broadcasts', 'notification', 'id', array['notification.broadcast']);
