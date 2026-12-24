-- The schedules of the edge functions (pg_cron + pg_net + Vault). NOT a migration: it needs the
-- project's URL and the scheduler key. Apply it with scripts/apply-schedules.sh, which sets the two
-- psql variables project_url and scheduler_key; see supabase/ops/README.md.
--
-- Safe to apply again: the Vault entries are updated in place and every job is unscheduled by name
-- before it is scheduled. The jobs read the URL and the key from Vault when they run, so neither is
-- written into cron.job.

begin;

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
create extension if not exists supabase_vault with schema vault;

select vault.update_secret(s.id, :'project_url') from vault.secrets s where s.name = 'project_url';
select vault.create_secret(:'project_url', 'project_url', 'Base URL of the project the scheduler calls')
 where not exists (select 1 from vault.secrets where name = 'project_url');

select vault.update_secret(s.id, :'scheduler_key') from vault.secrets s where s.name = 'scheduler_key';
select vault.create_secret(:'scheduler_key', 'scheduler_key', 'x-dm-cron-key of send-outbox and scheduled only')
 where not exists (select 1 from vault.secrets where name = 'scheduler_key');

select cron.unschedule(j.jobid) from cron.job j
 where j.jobname in (
   'dm-outbox', 'dm-digest-daily', 'dm-digest-weekly', 'dm-digest-daily-retry', 'dm-digest-weekly-retry',
   'dm-purge', 'dm-sweep-storage', 'dm-auth-orphans', 'dm-audit-checkpoint', 'dm-senior-transition', 'dm-dues-daily');
-- A migration schedules this one where pg_cron already exists; dm-purge does the same work and records it.
select cron.unschedule(j.jobid) from cron.job j where j.jobname = 'accounts-purge';

-- Times are UTC. 04:00 is about 06:00 to 07:00 in Sofia.
select cron.schedule('dm-outbox', '* * * * *', $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/send-outbox',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-dm-cron-key', (select decrypted_secret from vault.decrypted_secrets where name = 'scheduler_key')),
    body := '{"mode":"immediate"}'::jsonb,
    timeout_milliseconds := 60000)
$job$);

select cron.schedule('dm-digest-daily', '0 4 * * *', $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/send-outbox',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-dm-cron-key', (select decrypted_secret from vault.decrypted_secrets where name = 'scheduler_key')),
    body := '{"mode":"digest","period":"daily"}'::jsonb,
    timeout_milliseconds := 60000)
$job$);

select cron.schedule('dm-digest-weekly', '0 4 * * 1', $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/send-outbox',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-dm-cron-key', (select decrypted_secret from vault.decrypted_secrets where name = 'scheduler_key')),
    body := '{"mode":"digest","period":"weekly"}'::jsonb,
    timeout_milliseconds := 60000)
$job$);

-- Only the digests an earlier run could not send.
select cron.schedule('dm-digest-daily-retry', '20 5-18 * * *', $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/send-outbox',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-dm-cron-key', (select decrypted_secret from vault.decrypted_secrets where name = 'scheduler_key')),
    body := '{"mode":"digest","period":"daily","retry":true}'::jsonb,
    timeout_milliseconds := 60000)
$job$);

select cron.schedule('dm-digest-weekly-retry', '20 5-18 * * *', $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/send-outbox',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-dm-cron-key', (select decrypted_secret from vault.decrypted_secrets where name = 'scheduler_key')),
    body := '{"mode":"digest","period":"weekly","retry":true}'::jsonb,
    timeout_milliseconds := 60000)
$job$);

select cron.schedule('dm-purge', '17 3 * * *', $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/scheduled',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-dm-cron-key', (select decrypted_secret from vault.decrypted_secrets where name = 'scheduler_key')),
    body := '{"job":"purge"}'::jsonb,
    timeout_milliseconds := 60000)
$job$);

select cron.schedule('dm-sweep-storage', '40 3 * * *', $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/scheduled',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-dm-cron-key', (select decrypted_secret from vault.decrypted_secrets where name = 'scheduler_key')),
    body := '{"job":"sweep-storage"}'::jsonb,
    timeout_milliseconds := 60000)
$job$);

select cron.schedule('dm-auth-orphans', '55 3 * * *', $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/scheduled',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-dm-cron-key', (select decrypted_secret from vault.decrypted_secrets where name = 'scheduler_key')),
    body := '{"job":"auth-orphans"}'::jsonb,
    timeout_milliseconds := 60000)
$job$);

select cron.schedule('dm-audit-checkpoint', '30 2 * * *', $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/scheduled',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-dm-cron-key', (select decrypted_secret from vault.decrypted_secrets where name = 'scheduler_key')),
    body := '{"job":"audit-checkpoint"}'::jsonb,
    timeout_milliseconds := 60000)
$job$);

-- 03:10 in Sofia in winter (01:10 UTC), 04:10 in summer: pg_cron runs on UTC, and the SQL takes its date
-- from the Europe/Sofia calendar, so either hour promotes the same people.
select cron.schedule('dm-senior-transition', '10 1 * * *', $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/scheduled',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-dm-cron-key', (select decrypted_secret from vault.decrypted_secrets where name = 'scheduler_key')),
    body := '{"job":"senior-transition"}'::jsonb,
    timeout_milliseconds := 60000)
$job$);

-- The daily dues run (M2f): charges, voids and reminders, after the senior transition of the night. The SQL dates the run
-- on UTC, so 05:00 UTC (07:00 or 08:00 in Sofia) is the same day in both.
select cron.schedule('dm-dues-daily', '0 5 * * *', $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/scheduled',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-dm-cron-key', (select decrypted_secret from vault.decrypted_secrets where name = 'scheduler_key')),
    body := '{"job":"dues-daily"}'::jsonb,
    timeout_milliseconds := 60000)
$job$);

commit;
