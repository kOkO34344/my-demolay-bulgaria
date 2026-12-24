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

-- Staging gate only. It is here and not in a migration because seeds never run in production. Both guards
-- stay: the env=test settings row and the sink table above.
create function public.service_gate_probe(p_user_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_status text;
  v_banned timestamptz;
  v_sessions bigint := 0;
  v_tokens bigint := 0;
begin
  if not exists (select 1 from internal.settings s where s.key = 'env' and s.value = 'test')
     or pg_catalog.to_regclass('tests.sink_messages') is null then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'not_test_environment');
  end if;
  select m.status into v_status from public.members m where m.user_id = p_user_id;
  if pg_catalog.to_regclass('auth.users') is not null then
    execute 'select u.banned_until from auth.users u where u.id = $1' into v_banned using p_user_id;
  end if;
  if pg_catalog.to_regclass('auth.sessions') is not null then
    execute 'select count(*) from auth.sessions s where s.user_id = $1' into v_sessions using p_user_id;
  end if;
  if pg_catalog.to_regclass('auth.refresh_tokens') is not null then
    execute 'select count(*) from auth.refresh_tokens t where t.user_id = $1::text' into v_tokens using p_user_id;
  end if;
  return pg_catalog.jsonb_build_object(
    'memberStatus', v_status,
    'bannedUntil', case when v_banned is null then null else internal.iso(v_banned) end,
    'sessions', v_sessions,
    'refreshTokens', v_tokens);
end $$;

revoke all on function public.service_gate_probe(uuid) from public, anon, authenticated;
grant execute on function public.service_gate_probe(uuid) to service_role;

-- Lint allowlist: every function of band 92 is executable by service_role only.
insert into tests.lint_allow (kind, name, domain, reason) values
  ('service_function', 'public.outbox_claim', 'services', 'Claims due outbox rows with the recipient address and language.'),
  ('service_function', 'public.outbox_claim_digests', 'services', 'Claims the digest rows of members whose digest period is due.'),
  ('service_function', 'public.outbox_complete', 'services', 'Records the outcome of a send: sent, retry, failed, skipped or released.'),
  ('service_function', 'public.service_counter_take', 'services', 'Rate limits and SMS and e-mail budgets of the edge functions.'),
  ('service_function', 'public.service_counter_release', 'services', 'Returns a budget hit when nothing was sent.'),
  ('service_function', 'public.service_invitation_email', 'services', 'The address of a usable invitation, for signup codes.'),
  ('service_function', 'public.service_invitation_get', 'services', 'Loads an invitation and checks its token before the invitation e-mail is sent.'),
  ('service_function', 'public.service_member_exists', 'services', 'Detects that signup_finalize wrote no member.'),
  ('service_function', 'public.service_member_language', 'services', 'Message language for the GoTrue mail and SMS hooks.'),
  ('service_function', 'public.service_phone_verification', 'services', 'Whether signup sends a phone code (the phone_verification switch).'),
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
