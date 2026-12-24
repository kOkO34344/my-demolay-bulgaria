-- Dues (M2f.1): recording, voiding, receipts, the two ledgers, provider events and the audit trail.
begin;
select plan(32);
select tests.set_now('2027-01-10T09:00:00Z');

create function pg_temp.rec(p text, q text) returns jsonb language sql as $$ select tests.rows_as(p, q) -> 0 -> 'r' $$;
create function pg_temp.person(d text) returns text language sql as $$ select '''' || id::text || '''' from public.person_records where dem_id = d $$;

-- recording
create temp table pay1 on commit drop as select pg_temp.rec('u-treasurer',
  'select public.dues_record_payment(' || pg_temp.person('990104') || ', ''current'', ''cash'', 2000, date ''2027-01-09'') r') as r;
select is((select r ->> 'receiptNumber' from pay1), 'DM-R-2027-000006', 'the next receipt number follows the seeded five, no gaps');
select is((select count(*)::int from public.dues_receipts), 6, 'one receipt per payment');
select is((select r -> 'payment' is null from pay1), true, 'the answer is the payment itself');
select ok(tests.throws_code('u-treasurer', 'select public.dues_record_payment(' || pg_temp.person('990104') || ', ''current'', ''cash'', 2000, date ''2027-01-09'')', 'PT409', 'dues.errors.duplicatePayment'), 'the same payment twice is refused');
select lives_ok($$select tests.rows_as('u-treasurer', 'select public.dues_record_payment(' || pg_temp.person('990104') || ', ''current'', ''cash'', 2000, date ''2027-01-09'', null, null, true) r')$$, 'unless the duplicate is confirmed');
select ok(tests.throws_code('u-treasurer', 'select public.dues_record_payment(' || pg_temp.person('990104') || ', ''current'', ''cash'', 0, date ''2027-01-09'')', 'PT422', 'dues.errors.badAmount'), 'a zero amount');
select ok(tests.throws_code('u-treasurer', 'select public.dues_record_payment(' || pg_temp.person('990104') || ', ''current'', ''stripe'', 100, date ''2027-01-09'')', 'PT422', 'dues.errors.methodNotAllowed'), 'a card payment cannot be recorded by hand');
select ok(tests.throws_code('u-treasurer', 'select public.dues_record_payment(' || pg_temp.person('990104') || ', ''current'', ''cash'', 100, date ''2027-02-09'')', 'PT422', 'dues.errors.futureDate'), 'a future date');
select ok(tests.throws_code('u-treasurer', 'select public.dues_record_payment(' || pg_temp.person('990104') || ', ''other'', ''cash'', 100, date ''2027-01-09'')', 'PT422'), 'an unknown ledger');
select ok(tests.throws_code('u-member', 'select public.dues_record_payment(' || pg_temp.person('990104') || ', ''current'', ''cash'', 100, date ''2027-01-08'')', 'PT404'), 'a member cannot record (the person is hidden)');
select ok(tests.throws_code('u-treasurer', 'select public.dues_record_payment(' || pg_temp.person('990120') || ', ''current'', ''cash'', 100, date ''2027-01-08'')', 'PT404'), 'a treasurer cannot record for another chapter');
select lives_ok($$select tests.rows_as('u-admin', 'select public.dues_record_payment(' || pg_temp.person('990120') || ', ''current'', ''cash'', 100, date ''2027-01-08'') r')$$, 'the sysadmin can');

-- the balance moved and the old ledger did not
select is((select pg_temp.rec('u-treasurer', 'select public.dues_person_ledger(' || pg_temp.person('990104') || ') r') -> 'balances' -> 'current' ->> 'paidCents'), '4000', 'the allowed duplicate counts');
select is((select pg_temp.rec('u-treasurer', 'select public.dues_person_ledger(' || pg_temp.person('990107') || ') r') -> 'balances' -> 'legacy' ->> 'balanceCents'), (select pg_temp.rec('u-admin', 'select public.dues_person_ledger(' || pg_temp.person('990107') || ') r') -> 'balances' -> 'legacy' ->> 'balanceCents'), 'old balances read the same for both roles');
select is((select pg_temp.rec('u-treasurer', 'select public.dues_person_ledger(' || pg_temp.person('990107') || ') r') -> 'balances' -> 'current' ->> 'chargedCents'), '0', 'old debts are never summed into the current ledger');

-- voiding keeps the receipt number but cancels it
create temp table v1 on commit drop as select pg_temp.rec('u-admin', 'select public.dues_void_payment(' || (select '''' || (r ->> 'id') || '''' from pay1) || '::uuid, ''entered twice'') r') as r;
select is((select r ->> 'state' from v1), 'void', 'a void payment');
select is((select state from public.dues_receipts where payment_id = (select (r ->> 'id')::uuid from pay1)), 'cancelled', 'cancels its receipt');
select is((select count(*)::int from public.dues_receipts), 8, 'and receipt numbers still have no gaps');
select ok(tests.throws_code('u-admin', 'select public.dues_void_payment(' || (select '''' || (r ->> 'id') || '''' from pay1) || '::uuid, ''again'')', 'PT409', 'dues.errors.alreadyVoid'), 'voiding twice is a conflict');
select ok(tests.throws_code('u-treasurer', 'select public.dues_void_payment(' || (select '''' || (r ->> 'id') || '''' from pay1) || '::uuid, ''long enough reason'')', 'PT403'), 'a treasurer cannot void, only the national level');
select ok(tests.throws_code('u-admin', 'select public.dues_void_payment(' || (select '''' || (r ->> 'id') || '''' from pay1) || '::uuid, '''')', 'PT422'), 'a void needs a reason');
select ok(tests.throws_code('u-treasurer', 'update public.dues_payments set amount_cents = 1', '42501'), 'payments cannot be edited by app roles');
select throws_like($$delete from public.dues_payments$$, '%', 'payments cannot be deleted even by the owner role');
select throws_like($$update public.dues_receipts set number = 'x'$$, '%', 'receipt numbers cannot change');

-- receipts
select is((select pg_temp.rec('u-treasurer', 'select public.dues_receipt_get(' || (select '''' || (r ->> 'id') || '''' from pay1) || '::uuid) r') ->> 'number'), 'DM-R-2027-000006', 'the receipt reads back');
select ok(tests.throws_code('u-parent', 'select public.dues_receipt_get(' || (select '''' || (r ->> 'id') || '''' from pay1) || '::uuid)', 'PT404'), 'a stranger gets nothing');

-- the provider side
select is((select public.service_dues_provider_event('evt_1', 'checkout.session.completed', 'cs_unknown', 800, 'EUR') ->> 'reason'), 'unknown_session', 'an event for an unknown session is rejected');
select is((select public.service_dues_provider_event('evt_1', 'checkout.session.completed', 'cs_unknown', 800, 'EUR') ->> 'reason'), 'replay', 'and a repeat of the same event id is ignored');
select is((select count(*)::int from public.audit_log where action = 'dues.provider_event_rejected'), 1, 'one rejected event, one audit row');
select is((select public.service_dues_provider_event('evt_2', 'charge.refunded', 'cs_x', 100, 'EUR') ->> 'reason'), 'refund_manual', 'refunds are handled by hand');

-- the audit trail never carries contact data or amounts in free text
select is((select count(*)::int from public.audit_log where action = 'dues.payment_recorded' and chapter_id is not null), (select count(*)::int from public.audit_log where action = 'dues.payment_recorded'), 'payment audit rows carry the chapter');
select is((select count(*)::int from public.audit_log where action = 'dues.payment_voided'), 1, 'one audit row for the void');
select * from finish();
rollback;
