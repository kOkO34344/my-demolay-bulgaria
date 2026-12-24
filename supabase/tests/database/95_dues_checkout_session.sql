-- Dues (M2f.5): dues_checkout_session, what the payment-checkout function reads back with the caller's token.
begin;
select plan(12);
select tests.set_now('2027-01-10T09:00:00Z');
-- the seed claims no fixture account; this test claims one for the minor of the dues seed (his parent is linked by the fixtures)
update public.person_records set claimed_user_id = tests.uid('u-member') where dem_id = '990102';

create function pg_temp.rec(p text, q text) returns jsonb language sql as $$ select tests.rows_as(p, q) -> 0 -> 'r' $$;

create temp table c1 on commit drop as select pg_temp.rec('u-member', 'select public.dues_checkout_prepare(null, ''current'', 0) r') as r;
create temp table a0 on commit drop as select count(*)::int n from public.audit_log;
create temp table s1 on commit drop as
  select pg_temp.rec('u-member', 'select public.dues_checkout_session(' || quote_literal((select r ->> 'sessionId' from c1)) || ') r') as r;

select is(tests.keys((select r from s1)),
  array['amountCents','currency','expiresAt','ledger','personId','providerSessionId','reference','sessionId'], 'session answer shape');
select is((select r ->> 'amountCents' from s1), (select r ->> 'amountCents' from c1), 'the amount is the one SQL computed when the session was prepared');
select is((select r ->> 'reference' from s1), (select r ->> 'reference' from c1), 'and the reference too');
select is((select r ->> 'personId' from s1), (select id::text from public.person_records where dem_id = '990102'), 'the person is the payer''s subject');
select is((select r ->> 'providerSessionId' from s1), null, 'no provider session yet');
select is((select count(*)::int from public.audit_log), (select n from a0), 'reading the session writes no audit row');

select ok(tests.throws_code('u-parent', 'select public.dues_checkout_session(' || quote_literal((select r ->> 'sessionId' from c1)) || ')', 'PT404'),
  'another account cannot read the session');
select ok(tests.throws_code('u-member', 'select public.dues_checkout_session(' || quote_literal(tests.uid('no-such-session')) || ')', 'PT404'),
  'an unknown session is not found');
select ok(not has_function_privilege('anon', 'public.dues_checkout_session(uuid)', 'execute'), 'anon cannot call it');

-- once paid the session is no longer waiting
select public.service_dues_session_attach((select (r ->> 'sessionId')::uuid from c1), 'cs_test_session_1');
select is(pg_temp.rec('u-member', 'select public.dues_checkout_session(' || quote_literal((select r ->> 'sessionId' from c1)) || ') r') ->> 'providerSessionId',
  'cs_test_session_1', 'the attached provider session is returned');
select public.service_dues_provider_event('evt_session_1', 'checkout.session.completed', 'cs_test_session_1',
  (select (r ->> 'amountCents')::bigint from c1), 'EUR', 'pi_session_1');
select ok(tests.throws_code('u-member', 'select public.dues_checkout_session(' || quote_literal((select r ->> 'sessionId' from c1)) || ')', 'PT409',
  'dues.errors.sessionState'), 'a paid session is refused');

-- an expired session is refused too (sessions live 24 hours)
create temp table c2 on commit drop as select pg_temp.rec('u-member', 'select public.dues_checkout_prepare(null, ''current'', 1) r') as r;
select tests.set_now('2027-01-11T09:00:01Z');
select ok(tests.throws_code('u-member', 'select public.dues_checkout_session(' || quote_literal((select r ->> 'sessionId' from c2)) || ')', 'PT409',
  'dues.errors.sessionState'), 'an expired session is refused');

select * from finish();
rollback;
