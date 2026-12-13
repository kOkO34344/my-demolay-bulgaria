-- Accounts (M3.5): consent_set (photo toggle, privacy and terms refused, one audit row per call,
-- idempotency).
begin;
select plan(18);
select tests.set_now('2026-06-01T00:00:00Z');

create function pg_temp.call(p text, q text) returns jsonb language sql as $$
  select tests.rows_as(p, 'select ' || q || ' as r') -> 0 -> 'r'
$$;

select ok(tests.throws_code('anon', 'select public.consent_set(''photo'', true)', '42501'), 'anon cannot set a consent');
select ok(tests.throws_code('x-locked-pending', 'select public.consent_set(''photo'', true)', 'PT403'), 'a pending account is refused');
select ok(tests.throws_code('x-locked-expelled', 'select public.consent_set(''photo'', false)', 'PT403'), 'an expelled account is refused');
select ok(tests.throws_code('x-adult-member', 'select public.consent_set(''privacy'', false)', 'PT422'), 'privacy cannot be withdrawn here (PT422)');
select ok(tests.throws_code('x-adult-member', 'select public.consent_set(''terms'', true)', 'PT422'), 'terms cannot be toggled here (PT422)');
select ok(tests.throws_code('x-adult-member', 'select public.consent_set(''cookies'', true)', 'PT422'), 'an unknown kind is PT422');
select is((select count(*)::int from public.audit_log where action = 'member.consent_changed'), 0, 'a refused call writes no audit row');

create temp table base as select count(*)::int as n from public.member_consents where user_id = tests.uid('x-adult-member') and kind = 'photo';
create temp table c1 as select pg_temp.call('x-adult-member', 'public.consent_set(''photo'', true)') as r;
select is(tests.keys((select r from c1)), array['accepted', 'acceptedAt', 'kind', 'version'], 'consent_set returns the exact keys');
select is((select r ->> 'version' from c1), '2026-09', 'the current document version is recorded');
select is((select granted from public.member_consents where user_id = tests.uid('x-adult-member') and kind = 'photo' order by accepted_at desc, created_at desc limit 1), true, 'a granted photo consent row is appended');
select is((select count(*)::int from public.audit_log where action = 'member.consent_changed' and subject_user_id = tests.uid('x-adult-member')), 1, 'one audit row per call');
select is((select metadata from public.audit_log where action = 'member.consent_changed' and subject_user_id = tests.uid('x-adult-member')), '{"kind": "photo", "version": "2026-09", "accepted": true}'::jsonb, 'the audit row holds the kind, version and decision only');
select tests.set_now('2026-06-02T00:00:00Z');
select is((pg_temp.call('x-adult-member', 'public.consent_set(''photo'', false)') ->> 'accepted')::boolean, false, 'a withdrawal is recorded');
select is((select count(*)::int from public.member_consents where user_id = tests.uid('x-adult-member') and kind = 'photo'), (select n + 2 from base), 'consents are append-only: the earlier row stays');
select is((select count(*)::int from public.audit_log where action = 'member.consent_changed' and subject_user_id = tests.uid('x-adult-member')), 2, 'the withdrawal wrote its own audit row');

-- idempotency
select pg_temp.call('u-s03', 'public.consent_set(''photo'', true, ''70000000-0000-4000-8000-0000000000f2'')');
select pg_temp.call('u-s03', 'public.consent_set(''photo'', true, ''70000000-0000-4000-8000-0000000000f2'')');
select is((select count(*)::int from public.audit_log where request_id = '70000000-0000-4000-8000-0000000000f2'), 1, 'a repeated request id writes one audit row');
select is((select count(*)::int from public.member_consents where user_id = tests.uid('u-s03') and kind = 'photo' and accepted_at = '2026-06-02T00:00:00Z'), 1, 'a repeated request id appends one consent row');
select ok(tests.throws_code('u-s03', 'select public.verification_decide(tests.uid(''u-s11''), ''approve'', '''', ''70000000-0000-4000-8000-0000000000f2'')', 'PT409', 'dbCore.errors.requestIdReused'), 'the same request id for another action is PT409');

select * from finish();
rollback;
