-- Dues (M2f.1): the tables are closed, the functions are granted as intended, and the answers have the documented shape.
begin;
select plan(23);
select tests.set_now('2027-01-10T09:00:00Z');
-- the seed claims no fixture account; this test claims one for the minor of the dues seed (his parent is linked by the fixtures)
update public.person_records set claimed_user_id = tests.uid('u-member') where dem_id = '990102';

select is((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relname like 'dues\_%' and c.relkind = 'r' and not (c.relrowsecurity and c.relforcerowsecurity)), 0,
          'every dues table has forced row level security');
select is((select count(*)::int from information_schema.role_table_grants
           where table_schema = 'public' and table_name like 'dues\_%' and grantee in ('anon', 'authenticated')), 0, 'and no grants to app roles');
select is((select count(*)::int from pg_policies where schemaname = 'public' and tablename like 'dues\_%'), 0, 'and no policies (all access is through functions)');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname like 'service\_dues\_%' and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))),
          0, 'service functions are not executable by app roles');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname like 'service\_dues\_%' and has_function_privilege('service_role', p.oid, 'execute')), 4,
          'four service functions for service_role');
select ok(not has_function_privilege('anon', 'public.dues_overview(uuid,date,date)', 'execute'), 'anon cannot read the overview');
select ok(tests.throws_code('anon', 'select public.dues_my_overview()', '42501') or tests.throws_code('anon', 'select public.dues_my_overview()', 'PT401'), 'anon is refused');

-- shapes
create temp table o on commit drop as select
  tests.rows_as('u-treasurer', 'select public.dues_overview() r') -> 0 -> 'r' as overview,
  tests.rows_as('u-treasurer', 'select public.dues_members() r') -> 0 -> 'r' as members,
  tests.rows_as('u-treasurer', 'select public.dues_person_ledger(''d0e50000-0000-4000-8000-000000000109'') r') -> 0 -> 'r' as ledger,
  tests.rows_as('u-member', 'select public.dues_my_overview() r') -> 0 -> 'r' as mine;
select is(tests.keys((select overview from o)), array['arrearsCents','asOf','byChapter','chargedCents','collectedCents','counts','from','legacy','rates','remindersFrom','settings','startMonth','to','toCollectCents'], 'overview keys');
select is(tests.keys((select members from o)), array['items','total'], 'members keys') ;
select is(tests.keys((select ledger from o)), array['accountState','adjustments','balances','birthDateMissing','canAdjust','canRecord','charges','creditOverLimitCents','demIdMissing','legacyEntries','oldReference','owesDues','payments','plan','subject'], 'ledger keys');
select is(tests.keys((select mine from o)), array['adjustments','aheadMaxMonths','balances','charges','creditOverLimitCents','demIdMissing','legacyEntries','nextCharge','oldReference','owesDues','payerIs','paymentProvider','payments','plan','rates','settings','subject'], 'my overview keys');
select is((select mine -> 'subject' ->> 'id' from o), (select id::text from public.person_records where dem_id = '990102'), 'a claimed member sees the ledger of their registry record');
select is((select mine ->> 'payerIs' from o), 'self', 'as themselves');
select is((select mine -> 'balances' -> 'current' ->> 'balanceCents' from o), '400', 'with the part payment left open');

-- a parent sees the child; a stranger is refused
select is(tests.rows_as('u-parent', 'select public.dues_my_overview(''d0e50000-0000-4000-8000-000000000102'') r') -> 0 -> 'r' ->> 'payerIs', 'parent', 'a parent pays for the child');
select ok(tests.throws_code('u-member', 'select public.dues_person_ledger(''d0e50000-0000-4000-8000-000000000109'')', 'PT404') or tests.throws_code('u-member', 'select public.dues_person_ledger(''d0e50000-0000-4000-8000-000000000109'')', 'PT403'), 'a member cannot read another ledger');
select ok(tests.throws_code('u-member', 'select public.dues_overview()', 'PT403'), 'a member cannot read the overview');
select ok(tests.throws_code('u-member', 'select public.dues_members()', 'PT403'), 'nor the member list');
select ok(tests.throws_code('u-member', 'select public.dues_export(''members'')', 'PT403'), 'nor export');
select ok(tests.throws_code('u-treasurer', 'select public.dues_set_rates(date ''2028-01-01'', 900, 2700, 10800)', 'PT403'), 'a treasurer cannot set the rates');
select ok(tests.throws_code('u-treasurer', 'select public.dues_set_settings(''{}''::jsonb)', 'PT403'), 'nor the settings');
select is(tests.rows_as('u-admin', 'select public.dues_overview() r') -> 0 -> 'r' -> 'counts' ->> 'noDemId', '1', 'the sysadmin sees the whole country');
select is((select count(*)::int from jsonb_array_elements(tests.rows_as('u-admin', 'select public.dues_overview() r') -> 0 -> 'r' -> 'byChapter')), 2, 'both chapters');
select * from finish();
rollback;
