-- Dues (M2f.1): the card checkout flow, the old debts, reminders and the sysadmin notice.
begin;
select plan(19);
select tests.set_now('2027-01-10T09:00:00Z');
-- the seed claims no fixture account; this test claims one for the minor of the dues seed (his parent is linked by the fixtures)
update public.person_records set claimed_user_id = tests.uid('u-member') where dem_id = '990102';

create function pg_temp.rec(p text, q text) returns jsonb language sql as $$ select tests.rows_as(p, q) -> 0 -> 'r' $$;
create function pg_temp.person(d text) returns text language sql as $$ select '''' || id::text || '''' from public.person_records where dem_id = d $$;

-- the old ledger: two currencies, one fixed rate, nothing summed into the current ledger
create temp table l as select pg_temp.rec('u-admin', 'select public.dues_person_ledger(' || pg_temp.person('990107') || ') r') as r;
select is((select r -> 'balances' -> 'legacy' ->> 'chargedCents' from l), (select (round((3000 + 6000) * 100 / 195.583) + 4800)::text), 'old charges: leva converted at 1.95583 once, euro kept');
select is((select count(*)::int from public.dues_legacy_entries where original_currency = 'BGN' and amount_cents = original_minor), 0, 'leva rows are converted and keep their original amount') ;
select is((select count(*)::int from public.dues_legacy_unmatched), 1, 'an unknown person key lands in the unmatched list');
select ok(tests.throws_code('service', 'select public.service_dues_import_legacy(''[]''::jsonb, ' || quote_literal(tests.uid('u-admin')) || ')', 'PT422'), 'an empty batch is invalid');
select ok(tests.throws_code('u-admin', 'select public.service_dues_import_legacy(''[]''::jsonb, ' || quote_literal(tests.uid('u-admin')) || ')', '42501'), 'not even a sysadmin may call it');
select ok(not has_function_privilege('authenticated', 'public.service_dues_import_legacy(jsonb,uuid,uuid)', 'execute'), 'only service_role imports');

-- the card checkout: the amount is computed in SQL and the provider cannot change it
create temp table c1 on commit drop as select pg_temp.rec('u-member', 'select public.dues_checkout_prepare(null, ''current'', 0) r') as r;
select is(tests.keys((select r from c1)), array['aheadMonths','amountCents','currency','reference','sessionId'], 'checkout answer shape');
select is((select r ->> 'amountCents' from c1), '400', 'the checkout is the open balance');
select is((select r ->> 'currency' from c1), 'EUR', 'in euro');
select ok(tests.throws_code('u-parent', 'select public.dues_checkout_prepare(' || pg_temp.person('990109') || ', ''current'', 0)', 'PT404'), 'a parent cannot start a checkout for someone else');
select is(public.service_dues_session_attach((select (r ->> 'sessionId')::uuid from c1), 'cs_test_1') ->> 'state', 'pending', 'the provider session is attached');
select is(public.service_dues_provider_event('evt_a', 'checkout.session.completed', 'cs_test_1', 399, 'EUR') ->> 'reason', 'amount_mismatch', 'a different amount is rejected');
select is((select state from public.dues_provider_sessions where provider_session_id = 'cs_test_1'), 'rejected', 'and the session is closed');
create temp table c2 on commit drop as select pg_temp.rec('u-member', 'select public.dues_checkout_prepare(null, ''current'', 0) r') as r;
select public.service_dues_session_attach((select (r ->> 'sessionId')::uuid from c2), 'cs_test_2');
select is(public.service_dues_provider_event('evt_b', 'checkout.session.completed', 'cs_test_2', 400, 'EUR', 'pi_1') ->> 'state', 'applied', 'the right amount is applied');
select is((select balance from (select (pg_temp.rec('u-member', 'select public.dues_my_overview() r') -> 'balances' -> 'current' ->> 'balanceCents') balance) x), '0', 'the balance is cleared');
select is(public.service_dues_provider_event('evt_b', 'checkout.session.completed', 'cs_test_2', 400, 'EUR', 'pi_1') ->> 'reason', 'replay', 'a replayed event does not pay twice');
select is((select count(*)::int from public.dues_payments where method = 'stripe'), 1, 'one card payment');

-- reminders: only from the start date, one per stage, and a sysadmin notice that confirmations are pending
select tests.set_now('2027-02-10T09:00:00Z');
select internal.dues_run_daily('2027-02-10', true);
create temp table n1 on commit drop as select count(*) n from public.notifications where dedupe_key like 'dues:%' and dedupe_key not like 'dues:pending%' and title ->> 'key' = 'dues.notifications.reminder.title';
select ok((select n from n1) > 0, 'reminders are sent once reminders start');
select internal.dues_run_daily('2027-02-10', true);
select is((select count(*) from public.notifications where dedupe_key like 'dues:%' and dedupe_key not like 'dues:pending%' and title ->> 'key' = 'dues.notifications.reminder.title'), (select n from n1), 'and not twice for the same stage');
select * from finish();
rollback;
