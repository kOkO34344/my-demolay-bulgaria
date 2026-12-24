-- Dues (M2f.1, band 95): who owes what, payments, receipts and the old debts. Money is integer cents in EUR.
-- Every table has forced RLS and NO policy and NO grant for authenticated, anon or service_role: every read and write goes
-- through the definer RPCs of this band (each of which audits). A ledger row is keyed by a person record (person_id) or,
-- for a member who signed up without a registry record, by the account (user_id): exactly one is set, and the generated
-- subject_key is the one key every join uses. The person reference is restricted: ledger rows are never deleted (R9).
--
-- Two ledgers, `current` (from the start month) and `legacy` (the 2022-2026 old debts), are never summed.

-- Settings: one row, written only by dues_set_settings ---------------------------------------------------------------
create table public.dues_settings (
  id                    boolean primary key default true check (id),
  start_month           date not null default date '2027-01-01' check (start_month = pg_catalog.date_trunc('month', start_month)::date),
  generate_ahead_days   smallint not null default 14 check (generate_ahead_days between 0 and 60),
  reminder_offsets      smallint[] not null default '{-7,3,17,31}'
    check (pg_catalog.cardinality(reminder_offsets) between 1 and 8 and pg_catalog.array_position(reminder_offsets, null) is null),
  reminders_from        date,
  confirm_q18_retention boolean not null default false,
  confirm_q21_receipt   boolean not null default false,
  updated_by            uuid,
  updated_at            timestamptz not null default internal.now()
);
comment on table public.dues_settings is 'One row. reminders_from is unset until the sysadmin sets it at launch: before that date nothing is overdue and no reminder is sent.';
insert into public.dues_settings (id) values (true);

-- Rates: append-only, looked up at the period start and stored on the charge -----------------------------------------
create table public.dues_rates (
  id             uuid primary key default extensions.gen_random_uuid(),
  effective_from date not null check (effective_from = pg_catalog.date_trunc('month', effective_from)::date),
  monthly_cents  bigint not null check (monthly_cents >= 0),
  quarterly_cents bigint not null check (quarterly_cents >= 0),
  yearly_cents   bigint not null check (yearly_cents >= 0),
  created_by     uuid,
  created_at     timestamptz not null default internal.now()
);
create unique index dues_rates_effective_key on public.dues_rates (effective_from);
-- The placeholder rates (owner, 2026-12-22): 8 EUR a month, 24 a quarter, 96 a year. A reference row, not a seed.
insert into public.dues_rates (effective_from, monthly_cents, quarterly_cents, yearly_cents)
values (date '2027-01-01', 800, 2400, 9600);

-- Plans: append-only history; the current plan is the latest effective one -------------------------------------------
create table public.dues_plans (
  id             uuid primary key default extensions.gen_random_uuid(),
  person_id      uuid references public.person_records (id) on delete restrict,
  user_id        uuid references public.members (user_id) on delete restrict,
  subject_key    uuid generated always as (coalesce(person_id, user_id)) stored,
  cadence        text not null check (cadence in ('monthly', 'quarterly', 'yearly')),
  effective_from date not null check (effective_from = pg_catalog.date_trunc('month', effective_from)::date),
  chosen_by      uuid,
  created_at     timestamptz not null default internal.now(),
  check ((person_id is null) <> (user_id is null))
);
create index dues_plans_subject_idx on public.dues_plans (subject_key, effective_from desc);

-- Runs: the job log, one row per UTC day -----------------------------------------------------------------------------
create table public.dues_runs (
  id                  uuid primary key default extensions.gen_random_uuid(),
  run_date            date not null unique,
  charges_created     int not null default 0,
  charges_voided      int not null default 0,
  reminders_sent      int not null default 0,
  skipped_no_account  int not null default 0,
  skipped_no_dem_id   int not null default 0,
  created_at          timestamptz not null default internal.now()
);

-- Charges: one per person and period; update only to void -------------------------------------------------------------
create table public.dues_charges (
  id            uuid primary key default extensions.gen_random_uuid(),
  person_id     uuid references public.person_records (id) on delete restrict,
  user_id       uuid references public.members (user_id) on delete restrict,
  subject_key   uuid generated always as (coalesce(person_id, user_id)) stored,
  cadence       text not null check (cadence in ('monthly', 'quarterly', 'yearly')),
  period_start  date not null check (period_start = pg_catalog.date_trunc('month', period_start)::date),
  period_end    date not null check (period_end >= period_start),
  due_date      date not null,
  months_charged smallint not null check (months_charged between 1 and 12),
  rate_id       uuid not null references public.dues_rates (id) on delete restrict,
  amount_cents  bigint not null check (amount_cents >= 0),
  state         text not null default 'open' check (state in ('open', 'void')),
  void_reason   text check (void_reason in ('age_out', 'not_active')),
  run_id        uuid not null references public.dues_runs (id) on delete restrict,
  last_run_id   uuid not null references public.dues_runs (id) on delete restrict,
  created_at    timestamptz not null default internal.now(),
  check ((person_id is null) <> (user_id is null)),
  check ((state = 'void') = (void_reason is not null))
);
create unique index dues_charges_open_period_key on public.dues_charges (subject_key, period_start) where state = 'open';
create index dues_charges_subject_idx on public.dues_charges (subject_key, period_start);
create index dues_charges_due_idx on public.dues_charges (due_date) where state = 'open';
create index dues_charges_run_idx on public.dues_charges (run_id);

-- Provider sessions: the card payments that were started (service and definer RPCs only) -----------------------------
create table public.dues_provider_sessions (
  id                   uuid primary key default extensions.gen_random_uuid(),
  person_id            uuid references public.person_records (id) on delete restrict,
  user_id              uuid references public.members (user_id) on delete restrict,
  subject_key          uuid generated always as (coalesce(person_id, user_id)) stored,
  ledger               text not null check (ledger in ('current', 'legacy')),
  amount_cents         bigint not null check (amount_cents > 0),
  currency             text not null default 'EUR' check (currency = 'EUR'),
  reference            text not null check (pg_catalog.char_length(reference) <= 80),
  state                text not null default 'pending' check (state in ('pending', 'paid', 'expired', 'rejected')),
  provider             text not null default 'stripe' check (provider in ('stripe', 'sink')),
  provider_session_id  text unique check (provider_session_id is null or pg_catalog.char_length(provider_session_id) <= 255),
  created_by           uuid not null,
  expires_at           timestamptz not null,
  created_at           timestamptz not null default internal.now(),
  check ((person_id is null) <> (user_id is null))
);
create index dues_provider_sessions_subject_idx on public.dues_provider_sessions (subject_key);

-- Payments: update only to void ---------------------------------------------------------------------------------------
create table public.dues_payments (
  id                  uuid primary key default extensions.gen_random_uuid(),
  person_id           uuid references public.person_records (id) on delete restrict,
  user_id             uuid references public.members (user_id) on delete restrict,
  subject_key         uuid generated always as (coalesce(person_id, user_id)) stored,
  ledger              text not null check (ledger in ('current', 'legacy')),
  method              text not null check (method in ('bank_transfer', 'cash', 'stripe')),
  amount_cents        bigint not null check (amount_cents > 0),
  received_on         date not null,
  reference           text check (reference is null or pg_catalog.char_length(reference) <= 80),
  session_id          uuid references public.dues_provider_sessions (id) on delete restrict,
  provider_ref        text check (provider_ref is null or pg_catalog.char_length(provider_ref) <= 255),
  paid_by             uuid,
  recorded_by         uuid,
  note                text check (note is null or pg_catalog.char_length(note) <= 200),
  state               text not null default 'valid' check (state in ('valid', 'void')),
  void_reason         text check (void_reason is null or pg_catalog.char_length(void_reason) <= 200),
  voided_by           uuid,
  voided_at           timestamptz,
  created_at          timestamptz not null default internal.now(),
  check ((person_id is null) <> (user_id is null)),
  check (ledger = 'current' or person_id is not null),
  check ((state = 'void') = (void_reason is not null))
);
create index dues_payments_subject_idx on public.dues_payments (subject_key, received_on);
create index dues_payments_received_idx on public.dues_payments (received_on);
create unique index dues_payments_session_key on public.dues_payments (session_id) where session_id is not null;

-- Adjustments: append-only (delta below zero lowers what is owed) -----------------------------------------------------
create table public.dues_adjustments (
  id           uuid primary key default extensions.gen_random_uuid(),
  person_id    uuid references public.person_records (id) on delete restrict,
  user_id      uuid references public.members (user_id) on delete restrict,
  subject_key  uuid generated always as (coalesce(person_id, user_id)) stored,
  ledger       text not null check (ledger in ('current', 'legacy')),
  kind         text not null check (kind in ('waiver', 'correction', 'write_off', 'refund')),
  delta_cents  bigint not null check (delta_cents <> 0),
  reason_code  text not null check (reason_code ~ '^[a-z_]{2,40}$'),
  note         text check (note is null or pg_catalog.char_length(note) <= 200),
  created_by   uuid not null,
  created_at   timestamptz not null default internal.now(),
  check ((person_id is null) <> (user_id is null)),
  check (ledger = 'current' or person_id is not null)
);
create index dues_adjustments_subject_idx on public.dues_adjustments (subject_key);

-- Old debts: the actual numbers of the 2022-2026 ledger, never summed into the current ledger -------------------------
create table public.dues_legacy_entries (
  id                uuid primary key default extensions.gen_random_uuid(),
  person_id         uuid not null references public.person_records (id) on delete restrict,
  year              smallint,
  kind              text not null check (kind in ('opening', 'charge', 'payment')),
  amount_cents      bigint not null check (amount_cents > 0),
  original_minor    bigint not null check (original_minor > 0),
  original_currency text not null check (original_currency in ('EUR', 'BGN')),
  source_note       text check (source_note is null or pg_catalog.char_length(source_note) <= 200),
  import_batch      uuid not null,
  created_at        timestamptz not null default internal.now(),
  check ((kind = 'opening' and year is null) or (kind <> 'opening' and year between 2022 and 2026))
);
create unique index dues_legacy_entries_batch_key
  on public.dues_legacy_entries (import_batch, person_id, (coalesce(year, 0)), kind, amount_cents);
create index dues_legacy_entries_person_idx on public.dues_legacy_entries (person_id);

-- Old-debt rows that matched no person: sysadmin only, so nothing is dropped. personKey and kind only, no names.
create table public.dues_legacy_unmatched (
  id           uuid primary key default extensions.gen_random_uuid(),
  import_batch uuid not null,
  row          jsonb not null,
  reason       text not null check (pg_catalog.char_length(reason) <= 80),
  created_at   timestamptz not null default internal.now()
);
create index dues_legacy_unmatched_batch_idx on public.dues_legacy_unmatched (import_batch);

-- Reminders sent: one per charge and stage ----------------------------------------------------------------------------
create table public.dues_reminders (
  charge_id uuid not null references public.dues_charges (id) on delete restrict,
  stage     smallint not null check (stage between 1 and 8),
  sent_at   timestamptz not null default internal.now(),
  primary key (charge_id, stage)
);

-- Provider events: idempotency of the webhook; no payload is stored ---------------------------------------------------
create table public.dues_provider_events (
  id                uuid primary key default extensions.gen_random_uuid(),
  provider_event_id text not null unique check (pg_catalog.char_length(provider_event_id) <= 255),
  type              text not null check (pg_catalog.char_length(type) <= 80),
  session_id        uuid references public.dues_provider_sessions (id) on delete restrict,
  state             text not null check (state in ('applied', 'ignored', 'rejected')),
  reason            text check (reason is null or pg_catalog.char_length(reason) <= 80),
  amount_cents      bigint,
  created_at        timestamptz not null default internal.now()
);

-- Receipts: one numbered receipt per valid payment (R12), gapless within a year ---------------------------------------
create table public.dues_receipt_counters (
  year    smallint primary key,
  last_no int not null check (last_no >= 0)
);
create table public.dues_receipts (
  id           uuid primary key default extensions.gen_random_uuid(),
  payment_id   uuid not null unique references public.dues_payments (id) on delete restrict,
  number       text not null unique check (number ~ '^DM-R-[0-9]{4}-[0-9]{6}$'),
  issued_at    timestamptz not null default internal.now(),
  purpose      text not null check (purpose in ('dues', 'old_debts')),
  period_from  date,
  period_to    date,
  state        text not null default 'valid' check (state in ('valid', 'cancelled')),
  cancelled_at timestamptz,
  check ((period_from is null) = (period_to is null)),
  check ((state = 'cancelled') = (cancelled_at is not null))
);

-- Immutability --------------------------------------------------------------------------------------------------------
create trigger dues_rates_immutable before update or delete on public.dues_rates
  for each row execute function internal.deny_mutation();
create trigger dues_plans_immutable before update or delete on public.dues_plans
  for each row execute function internal.deny_mutation();
create trigger dues_adjustments_immutable before update or delete on public.dues_adjustments
  for each row execute function internal.deny_mutation();
create trigger dues_legacy_entries_immutable before update or delete on public.dues_legacy_entries
  for each row execute function internal.deny_mutation();
create trigger dues_legacy_unmatched_immutable before update or delete on public.dues_legacy_unmatched
  for each row execute function internal.deny_mutation();
create trigger dues_reminders_immutable before update or delete on public.dues_reminders
  for each row execute function internal.deny_mutation();
create trigger dues_receipt_counters_no_delete before delete on public.dues_receipt_counters
  for each row execute function internal.deny_mutation();
create trigger dues_settings_no_delete before delete on public.dues_settings
  for each row execute function internal.deny_mutation();
create trigger dues_runs_no_delete before delete on public.dues_runs
  for each row execute function internal.deny_mutation();
create trigger dues_provider_events_immutable before update or delete on public.dues_provider_events
  for each row execute function internal.deny_mutation();
create trigger dues_provider_sessions_no_delete before delete on public.dues_provider_sessions
  for each row execute function internal.deny_mutation();

-- A charge changes only to void: everything else is frozen; and a delete is refused.
create function internal.dues_charges_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = 'PT403', message = 'dbCore.errors.forbidden', hint = 'immutable';
  end if;
  if tg_op = 'UPDATE' then
    if old.state = 'void'
       or new.state <> 'void'
       or (pg_catalog.to_jsonb(new) - 'subject_key' - 'state' - 'void_reason' - 'last_run_id') <> (pg_catalog.to_jsonb(old) - 'subject_key' - 'state' - 'void_reason' - 'last_run_id') then
      raise exception using errcode = 'PT403', message = 'dbCore.errors.forbidden', hint = 'immutable';
    end if;
    return new;
  end if;
  -- insert: an open period never overlaps another open period of the same person (no exclusion constraint:
  -- create extension is baseline-only)
  if new.state = 'open' and exists (
       select 1 from public.dues_charges c
        where c.subject_key = new.subject_key and c.state = 'open'
          and c.period_start <= new.period_end and c.period_end >= new.period_start) then
    perform internal.raise_conflict('dues.errors.periodOverlap');
  end if;
  return new;
end $$;
create trigger dues_charges_guard before insert or update or delete on public.dues_charges
  for each row execute function internal.dues_charges_guard();

-- A payment changes only to void; a receipt only to cancelled.
create function internal.dues_payments_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' or old.state = 'void' or new.state <> 'void'
     or (pg_catalog.to_jsonb(new) - 'subject_key' - 'state' - 'void_reason' - 'voided_by' - 'voided_at')
        <> (pg_catalog.to_jsonb(old) - 'subject_key' - 'state' - 'void_reason' - 'voided_by' - 'voided_at') then
    raise exception using errcode = 'PT403', message = 'dbCore.errors.forbidden', hint = 'immutable';
  end if;
  return new;
end $$;
create trigger dues_payments_guard before update or delete on public.dues_payments
  for each row execute function internal.dues_payments_guard();

create function internal.dues_receipts_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' or old.state = 'cancelled' or new.state <> 'cancelled'
     or (pg_catalog.to_jsonb(new) - 'subject_key' - 'state' - 'cancelled_at') <> (pg_catalog.to_jsonb(old) - 'subject_key' - 'state' - 'cancelled_at') then
    raise exception using errcode = 'PT403', message = 'dbCore.errors.forbidden', hint = 'immutable';
  end if;
  return new;
end $$;
create trigger dues_receipts_guard before update or delete on public.dues_receipts
  for each row execute function internal.dues_receipts_guard();

-- Provider sessions change only their state and provider id (never the amount or the person).
create function internal.dues_sessions_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (pg_catalog.to_jsonb(new) - 'subject_key' - 'state' - 'provider_session_id') <> (pg_catalog.to_jsonb(old) - 'subject_key' - 'state' - 'provider_session_id') then
    raise exception using errcode = 'PT403', message = 'dbCore.errors.forbidden', hint = 'immutable';
  end if;
  return new;
end $$;
create trigger dues_provider_sessions_guard before update on public.dues_provider_sessions
  for each row execute function internal.dues_sessions_guard();

-- RLS: forced, no policy, no grant -----------------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['dues_settings', 'dues_rates', 'dues_plans', 'dues_runs', 'dues_charges', 'dues_provider_sessions',
                           'dues_payments', 'dues_adjustments', 'dues_legacy_entries', 'dues_legacy_unmatched', 'dues_reminders',
                           'dues_provider_events', 'dues_receipt_counters', 'dues_receipts'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
  end loop;
end $$;

-- Indexes behind the foreign keys (a delete restrict check and the owner lookups use them)
create index dues_plans_person_idx on public.dues_plans (person_id);
create index dues_plans_user_idx on public.dues_plans (user_id);
create index dues_charges_person_idx on public.dues_charges (person_id);
create index dues_charges_user_idx on public.dues_charges (user_id);
create index dues_charges_rate_idx on public.dues_charges (rate_id);
create index dues_charges_last_run_idx on public.dues_charges (last_run_id);
create index dues_provider_sessions_person_idx on public.dues_provider_sessions (person_id);
create index dues_provider_sessions_user_idx on public.dues_provider_sessions (user_id);
create index dues_payments_person_idx on public.dues_payments (person_id);
create index dues_payments_user_idx on public.dues_payments (user_id);
create index dues_payments_session_idx on public.dues_payments (session_id);
create index dues_adjustments_person_idx on public.dues_adjustments (person_id);
create index dues_adjustments_user_idx on public.dues_adjustments (user_id);
create index dues_provider_events_session_idx on public.dues_provider_events (session_id);

comment on table public.dues_rates is 'Dues rates by effective month (reference data; whole cents). No grant: read through the band 95 functions.';
comment on table public.dues_plans is 'PII: the payment cadence a person chose (monthly, quarterly, yearly), kept as history. No grant.';
comment on table public.dues_runs is 'One row per daily dues run (counts only). No grant.';
comment on table public.dues_charges is 'PII: dues charged per person and period. Void only, never edited or deleted. No grant.';
comment on table public.dues_provider_sessions is 'PII: card payment sessions prepared in SQL (amount fixed here, never taken from the client). No grant.';
comment on table public.dues_adjustments is 'PII: append-only corrections to a balance, with a reason code. No grant.';
comment on table public.dues_legacy_entries is 'PII: the old ledger (2022 to 2026) per person, original amount and currency kept. Append-only. No grant.';
comment on table public.dues_reminders is 'Which reminder stage was sent for which charge (idempotency of the daily run). No grant.';
comment on table public.dues_provider_events is 'Idempotency of the payment provider webhook: event ids only, no payload. No grant.';
comment on table public.dues_receipt_counters is 'The gapless receipt number counter per year, locked by the issuing transaction. No grant.';
comment on table public.dues_receipts is 'PII: numbered receipts, one per payment; cancelled, never deleted. No grant.';
comment on table public.dues_payments is 'PII: who paid what (account ids and a bank reference). No grant: read only through the definer RPCs of band 95.';
comment on table public.dues_legacy_unmatched is 'PII: old-debt rows that matched no person (key and kind only). Sysadmin only.';
revoke all on function internal.dues_charges_guard(), internal.dues_payments_guard(), internal.dues_receipts_guard(),
  internal.dues_sessions_guard() from public, anon, authenticated;
