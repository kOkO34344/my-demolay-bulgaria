-- Services (M4b.1, band 92): storage for the service-only SQL the edge functions call. The outbox gains
-- its retry and lease columns; three new tables hold operational counters, audit checkpoints and job
-- runs. Every new table has forced RLS, no policy and no grant to any API role: only the security definer
-- functions of this band reach them. Nothing here is an administrative action, so nothing writes
-- audit_log (decision 17).

alter table public.email_outbox
  add column next_attempt_at timestamptz not null default internal.now(),
  add column locked_until timestamptz,
  add column locked_by text,
  add column provider_id text;
create index email_outbox_due_idx on public.email_outbox (next_attempt_at) where state = 'pending';
comment on column public.email_outbox.next_attempt_at is 'Earliest time the sender may claim the row (retry backoff). Not PII.';
comment on column public.email_outbox.locked_until is 'Lease of the worker that claimed the row; free again once it passed. Not PII.';
comment on column public.email_outbox.locked_by is 'Name of the worker holding the lease. Not PII.';
comment on column public.email_outbox.provider_id is 'Message id returned by the e-mail provider. Not PII.';

create table public.service_counters (
  key          text not null check (key ~ '^[0-9a-f]{64}$'),
  window_start timestamptz not null,
  hits         int not null,
  primary key (key, window_start)
);
create index service_counters_window_idx on public.service_counters (window_start);
comment on table public.service_counters is 'Rate limit and budget counters of the edge functions. The key is a sha256 over a value the function already HMACed, never an address, phone or IP. No grants.';

create table public.audit_checkpoints (
  id            bigint generated always as identity primary key,
  taken_at      timestamptz not null default internal.now(),
  seq           bigint not null,
  row_hash      text not null,
  chain_ok      boolean not null,
  first_bad_seq bigint,
  delivery      text check (delivery in ('email', 'none', 'failed')),
  delivered_at  timestamptz
);
comment on table public.audit_checkpoints is 'Heads of the audit hash chain, taken by the scheduled job. No personal data. Never purged. No grants.';

create table public.job_runs (
  id          bigint generated always as identity primary key,
  job         text not null,
  ok          boolean not null,
  summary     jsonb not null default '{}',
  finished_at timestamptz not null default internal.now()
);
create index job_runs_finished_idx on public.job_runs (finished_at);
comment on table public.job_runs is 'Results of scheduled jobs: counts only, no personal data. No grants.';

do $$
declare
  t text;
begin
  foreach t in array array['service_counters', 'audit_checkpoints', 'job_runs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
  end loop;
end $$;
