-- Harness smoke: the helpers work under the CLI runner, tests.* exists only after seeding, the seed gate
-- and the test clock behave, fixtures are fictional, and the audit chain is clean after all seeds.
-- (This file may mention dm.seeding: it is one of the three allowlisted paths.)
begin;
select plan(18);

select has_schema('tests', 'schema tests exists after seeding');
select has_function('tests', 'rows_as', array['text', 'text'], 'tests.rows_as exists');
select has_table('tests', 'lint_allow', 'tests.lint_allow exists');
select has_table('tests', 'audited_rpcs', 'tests.audited_rpcs exists');

-- as_user, then a single statement, then reset: assertions run as the owner afterwards.
select tests.as_user('u-officer');
create temp table smoke_can on commit drop as select app.can_anywhere('post.submit') as v;
select tests.reset();
select is((select v from smoke_can), true, 'as_user then app.can works (a secretary can submit posts)');
select is(current_user::text, 'postgres', 'is() after tests.reset() runs as the session owner');

select is(tests.rows_as('u-officer', $$ select 1 as x $$), '[{"x": 1}]'::jsonb, 'rows_as returns the rows as json');
select ok(tests.throws_code('u-member', $$ select public.get_member(tests.uid('u-s11')) $$, 'PT404', 'dbCore.errors.notFound'),
          'throws_code sees the SQLSTATE and the message key');
select is(current_user::text, 'postgres', 'the role is restored after rows_as and throws_code');

-- seed gate and test clock
select is(internal.is_seeding(), false, 'the seed gate is closed outside seeds');
set local dm.seeding = 'on';
select is(internal.is_seeding(), true, 'the seed gate opens with the env=test row and dm.seeding');
set local dm.seeding = 'off';
select tests.set_now('2026-06-01T00:00:00Z');
select is(internal.now(), '2026-06-01T00:00:00Z'::timestamptz, 'internal.now() honours the transaction-local test clock');

-- fixtures are fictional
select is((select count(*)::int from auth.users where email not like '%@example.org'), 0, 'every auth.users e-mail ends in @example.org');
select is((select count(*)::int from auth.users where phone not like '+359000%'), 0, 'every phone starts +359000');
select is((select count(*)::int from public.members where not is_fictional), 0, 'every member is fictional');
select is((select count(*)::int from public.chapters where is_fictional), 1, 'exactly one chapter is fictional');
select is((select count(*)::int from public.members), 33, 'the persona catalogue is seeded');

select is(internal.audit_verify(), null, 'the audit chain is clean after all seeds');

select * from finish();
rollback;
