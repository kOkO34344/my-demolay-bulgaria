-- M4b services: the development sink. Seeds never run in production, so neither this table nor the sink exists there.
-- It stores the e-mails and text messages of a stack without providers, plaintext codes included. No API role may
-- read it (RLS forced, no policy, every grant revoked); the dev-sink function reads it over the direct Postgres
-- connection only. M4b.1 appends the tests.lint_allow rows of its functions and the message languages of the personas.
create table tests.sink_messages (
  id         bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  channel    text not null check (channel in ('email', 'sms')),
  recipient  text not null,
  subject    text,
  body       text not null,
  meta       jsonb not null default '{}'
);
create index sink_messages_recipient_idx on tests.sink_messages (recipient, id desc);

alter table tests.sink_messages enable row level security;
alter table tests.sink_messages force row level security;
revoke all on tests.sink_messages from public, anon, authenticated, service_role;
