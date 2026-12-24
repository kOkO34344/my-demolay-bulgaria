-- Dues (M2f.1): fictional people and ledger rows. Only fictional data: DeM IDs 990101 to 990140 (inside the fictional range
-- 990001 to 990999), example.test addresses, +359 000 000 xxx phones, invented names. The persona members of the fixtures keep
-- their own ledger as members without a registry record (the self-signup case); this seed adds registry people around them.
-- Everything is generated with the real functions at fixed dates (tests never use the real clock): the January 2027 charges at
-- 5 January 2027, receipts for every payment, the old debts through service_dues_import_legacy. Reminders are not sent here.
set local dm.seeding = 'on';
-- The seed's own clock is a fixed date in the past (the charge run names its date): the audit rows it writes (the run and the
-- old-debts import) must not be dated after the rows the tests write on the wall clock, which list the newest first.
select tests.set_now('2026-12-01 09:00:00+00');

-- The people. None is claimed by a fixture account: other bands count the audit rows and notifications of those accounts.
insert into public.person_records (id, dem_id, import_key, first_name_en, last_name_en, first_name_bg, last_name_bg, member_type,
                                   chapter_id, birth_date, email, phone, source, claimed_user_id, is_fictional) values
  -- an adult active member (19 in January 2027) with an account
  ('d0e50000-0000-4000-8000-000000000101', '990101', '990101', 'Asen', 'Mirchev', 'Асен', 'Мирчев', 'active',
   'c0a00000-0000-4000-8000-000000000001', '2007-01-15', 'asen.mirchev@example.org', '+359 000 000 101', 'manual', null, true),
  -- a minor with a parent (u-parent is linked to u-member by the fixtures)
  ('d0e50000-0000-4000-8000-000000000102', '990102', '990102', 'Boyan', 'Penchev', 'Боян', 'Пенчев', 'active',
   'c0a00000-0000-4000-8000-000000000001', '2009-01-15', null, null, 'manual', null, true),
  -- turns 21 on 15 January 2027: the last chargeable month is January
  ('d0e50000-0000-4000-8000-000000000103', '990103', '990103', 'Vasil', 'Rangelov', 'Васил', 'Рангелов', 'active',
   'c0a00000-0000-4000-8000-000000000001', '2006-01-15', 'vasil.rangelov@example.org', '+359 000 000 103', 'manual', null, true),
  -- no account, a yearly plan
  ('d0e50000-0000-4000-8000-000000000104', '990104', '990104', 'Georgi', 'Slavov', 'Георги', 'Славов', 'active',
   'c0a00000-0000-4000-8000-000000000001', '2009-05-05', null, null, 'manual', null, true),
  -- no account and no date of birth: charged and listed under "birth date missing"
  ('d0e50000-0000-4000-8000-000000000105', '990105', '990105', 'Dimo', 'Tanev', 'Димо', 'Танев', 'active',
   'c0a00000-0000-4000-8000-000000000001', null, null, null, 'manual', null, true),
  -- a suspended member: no new charges
  ('d0e50000-0000-4000-8000-000000000106', '990106', '990106', 'Emil', 'Uzunov', 'Емил', 'Узунов', 'active',
   'c0a00000-0000-4000-8000-000000000001', '2007-01-15', null, null, 'manual', null, true),
  -- a senior with old debts and nothing new
  ('d0e50000-0000-4000-8000-000000000107', '990107', '990107', 'Zhelyo', 'Filipov', 'Желю', 'Филипов', 'senior',
   'c0a00000-0000-4000-8000-000000000001', '2002-01-15', null, null, 'manual', null, true),
  -- an advisor: pays through eScribe, owes nothing here
  ('d0e50000-0000-4000-8000-000000000108', '990108', '990108', 'Ivo', 'Hristov', 'Иво', 'Христов', 'advisor',
   'c0a00000-0000-4000-8000-000000000001', '1980-03-03', null, null, 'manual', null, true),
  -- quarterly plan, overpayment and a payment ahead
  ('d0e50000-0000-4000-8000-000000000109', '990109', '990109', 'Kalin', 'Lazarov', 'Калин', 'Лазаров', 'active',
   'c0a00000-0000-4000-8000-000000000001', '2008-08-08', null, null, 'manual', null, true),
  -- old debts only (a leva year)
  ('d0e50000-0000-4000-8000-000000000110', '990110', '990110', 'Lyubo', 'Manev', 'Любо', 'Манев', 'senior',
   'c0a00000-0000-4000-8000-000000000001', '2003-02-02', null, null, 'manual', null, true),
  ('d0e50000-0000-4000-8000-000000000111', '990111', '990111', 'Miro', 'Nikolov', 'Миро', 'Николов', 'senior',
   'c0a00000-0000-4000-8000-000000000001', '2002-06-06', null, null, 'manual', null, true),
  -- an active member of another chapter with a payment, for the isolation tests
  ('d0e50000-0000-4000-8000-000000000120', '990120', '990120', 'Nayden', 'Ozhekov', 'Найден', 'Ожеков', 'active',
   'c0a00000-0000-4000-8000-000000000002', '2008-12-12', null, null, 'manual', null, true),
  -- no DeM ID: listed as an exception, not charged
  ('d0e50000-0000-4000-8000-000000000130', null, 'ledger-row-990130', 'Orlin', 'Pavlov', 'Орлин', 'Павлов', 'active',
   'c0a00000-0000-4000-8000-000000000001', '2008-09-09', null, null, 'ledger', null, true);

-- Plans: quarterly for 990103 and 990109, yearly for 990104 (chosen by the payer where the person has an account)
insert into public.dues_plans (person_id, cadence, effective_from, chosen_by) values
  ('d0e50000-0000-4000-8000-000000000103', 'quarterly', '2027-01-01', null),
  ('d0e50000-0000-4000-8000-000000000109', 'quarterly', '2027-01-01', null),
  ('d0e50000-0000-4000-8000-000000000104', 'yearly', '2027-01-01', null);

-- Reminders start in February 2027 (the sysadmin sets this at launch).
update public.dues_settings set reminders_from = '2027-02-01', updated_at = internal.now() where id;

-- The January charges (no reminders here)
select internal.dues_run_daily('2027-01-05', false);

-- Payments, each with its numbered receipt. Written directly (no audit rows and no messages in a seed: the tests of other
-- bands count audit rows and notifications of the fixture accounts). The treasurer of chapter 1 recorded all but one.
create function pg_temp.pay(p_person uuid, p_ledger text, p_method text, p_amount bigint, p_on date, p_ref text, p_note text, p_by uuid) returns void
language plpgsql as $$
declare
  v_pool bigint := internal.dues_pool(p_person);
  v_pay uuid;
  v_from date;
  v_to date;
begin
  insert into public.dues_payments (person_id, ledger, method, amount_cents, received_on, reference, recorded_by, note)
  values (p_person, p_ledger, p_method, p_amount, p_on, p_ref, p_by, p_note) returning id into v_pay;
  if p_ledger = 'current' then
    select pp.period_from, pp.period_to into v_from, v_to from internal.dues_payment_periods(p_person, v_pool, p_amount) pp;
  end if;
  insert into public.dues_receipts (payment_id, number, purpose, period_from, period_to)
  values (v_pay, internal.dues_next_receipt_number(2027), case when p_ledger = 'legacy' then 'old_debts' else 'dues' end, v_from, v_to);
end $$;
select pg_temp.pay('d0e50000-0000-4000-8000-000000000101', 'current', 'bank_transfer', 800, date '2027-01-04', 'DM-990101-2027-01', null, tests.uid('u-treasurer'));
select pg_temp.pay('d0e50000-0000-4000-8000-000000000109', 'current', 'cash', 5000, date '2027-01-06', 'DM-990109-2027-01', 'overpayment: credit', tests.uid('u-treasurer'));
select pg_temp.pay('d0e50000-0000-4000-8000-000000000120', 'current', 'bank_transfer', 800, date '2027-01-07', 'DM-990120-2027-01', null, tests.uid('u-admin'));
select pg_temp.pay('d0e50000-0000-4000-8000-000000000102', 'current', 'bank_transfer', 400, date '2027-01-08', 'DM-990102-2027-01', 'half of January', tests.uid('u-treasurer'));

-- The old debts of four people (the actual numbers of the ledger; 2022 to 2025 in leva, 2026 in euro)
select public.service_dues_import_legacy(
  '[{"personKey":"990107","year":null,"kind":"opening","amountMinor":3000,"currency":"BGN","note":"opening debt"},
    {"personKey":"990107","year":2025,"kind":"charge","amountMinor":6000,"currency":"BGN","note":null},
    {"personKey":"990107","year":2025,"kind":"payment","amountMinor":2000,"currency":"BGN","note":null},
    {"personKey":"990107","year":2026,"kind":"charge","amountMinor":4800,"currency":"EUR","note":null},
    {"personKey":"990110","year":null,"kind":"opening","amountMinor":1500,"currency":"BGN","note":null},
    {"personKey":"990110","year":2024,"kind":"charge","amountMinor":6000,"currency":"BGN","note":null},
    {"personKey":"990110","year":2024,"kind":"payment","amountMinor":6000,"currency":"BGN","note":null},
    {"personKey":"990111","year":2026,"kind":"charge","amountMinor":4800,"currency":"EUR","note":null},
    {"personKey":"990111","year":2026,"kind":"payment","amountMinor":4800,"currency":"EUR","note":null},
    {"personKey":"990101","year":2025,"kind":"charge","amountMinor":3000,"currency":"BGN","note":null},
    {"personKey":"990101","year":2025,"kind":"payment","amountMinor":1000,"currency":"BGN","note":null},
    {"personKey":"990999","year":2025,"kind":"charge","amountMinor":1000,"currency":"BGN","note":null}]'::jsonb,
  tests.uid('u-admin'), 'd0e50000-0000-4000-8000-0000000000f1');
-- a payment on the old debts: the old and the new ledger stay apart
select pg_temp.pay('d0e50000-0000-4000-8000-000000000107', 'legacy', 'bank_transfer', 1500, date '2027-01-07', 'DM-990107-OLD', null, tests.uid('u-admin'));

-- Lint allowlist: the service functions of band 95 are executable by service_role only.
insert into tests.lint_allow (kind, name, domain, reason) values
  ('service_function', 'public.service_dues_run_daily', 'dues', 'The daily job: charges, voids and reminders.'),
  ('service_function', 'public.service_dues_session_attach', 'dues', 'Attaches the provider session id to a prepared card payment.'),
  ('service_function', 'public.service_dues_provider_event', 'dues', 'Applies a verified provider event (idempotent on the event id).'),
  ('service_function', 'public.service_dues_import_legacy', 'dues', 'Loads the old debts from the import script.');
