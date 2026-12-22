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

-- Lint allowlist: every function of band 92 is executable by service_role only.
insert into tests.lint_allow (kind, name, domain, reason) values
  ('service_function', 'public.outbox_claim', 'services', 'Claims due outbox rows with the recipient address and language.'),
  ('service_function', 'public.outbox_claim_digests', 'services', 'Claims the digest rows of members whose digest period is due.'),
  ('service_function', 'public.outbox_complete', 'services', 'Records the outcome of a send: sent, retry, failed, skipped or released.'),
  ('service_function', 'public.service_counter_take', 'services', 'Rate limits and SMS and e-mail budgets of the edge functions.'),
  ('service_function', 'public.service_invitation_email', 'services', 'The address of a usable invitation, for signup codes.'),
  ('service_function', 'public.service_invitation_get', 'services', 'Loads an invitation and checks its token before the invitation e-mail is sent.'),
  ('service_function', 'public.service_member_exists', 'services', 'Detects that signup_finalize wrote no member.'),
  ('service_function', 'public.service_member_language', 'services', 'Message language for the GoTrue mail and SMS hooks.'),
  ('service_function', 'public.service_orphan_auth_user_ids', 'services', 'Lists signup users without a member row for cleanup.'),
  ('service_function', 'public.service_gate_probe', 'services', 'Staging gate: member status, ban and session counts; refuses outside test environments.'),
  ('service_function', 'public.audit_checkpoint_take', 'services', 'Scheduled external checkpoint of the audit hash chain.'),
  ('service_function', 'public.audit_checkpoint_mark', 'services', 'Records how a checkpoint was delivered.'),
  ('service_function', 'public.storage_orphans', 'services', 'Storage objects no row references, for the sweep job.'),
  ('service_function', 'public.watermark_leftovers', 'services', 'Temporary watermarked ritual copies, for the sweep job.'),
  ('service_function', 'public.resource_uploads_expired', 'services', 'Unconsumed upload reservations older than a day, for the sweep job.'),
  ('service_function', 'public.resource_uploads_forget', 'services', 'Removes reservations after their objects were deleted.'),
  ('service_function', 'public.service_purge_registry_rows', 'services', 'Scheduled purge of staged registry import rows.'),
  ('service_function', 'public.purge_service_data', 'services', 'Scheduled purge of old outbox, counter, job and sink rows.'),
  ('service_function', 'public.job_run_record', 'services', 'Job log of the scheduled functions.');

-- Message languages of the personas (members.language comes from M4a.2 and defaults to bg): the parent
-- reads mail in English, everyone else in Bulgarian. A seed is not an audited action.
set local dm.seeding = 'on';
update public.members set language = 'en' where user_id = tests.uid('u-parent');
