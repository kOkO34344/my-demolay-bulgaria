-- M2c.9: only a system administrator applies a registry import or maps a position from an exception
-- (decision 26), and a checked import notifies the system administrators once (decision 29).
-- The Executive Director and the National Secretary hold integration.read / integration.manage at national
-- scope, so they stage, check, discard and handle exceptions; registry_import_apply and the map_position
-- resolution need system.manage. Synthetic subjects (an Executive Director, a National Representative and a
-- second system administrator) are created in this rolled-back transaction.
begin;
select plan(84);

select tests.set_now('2026-06-01T00:00:00Z');

create function pg_temp.hint(p text, q text) returns text language plpgsql as $$
declare v text;
begin
  perform tests.as_persona(p);
  begin
    execute q;
  exception when others then
    get stacked diagnostics v = pg_exception_hint;
    perform tests.reset();
    return v;
  end;
  perform tests.reset();
  return null;
end $$;
create function pg_temp.call(p text, q text) returns jsonb language sql as $$
  select tests.rows_as(p, format('select (%s) as r', q)) -> 0 -> 'r'
$$;
create function pg_temp.mk(p text, p_role text, p_level text default 'national') returns uuid language plpgsql as $$
begin
  insert into auth.users (id, email) values (tests.uid(p), p || '@example.org');
  insert into public.members (user_id, username, first_name_en, first_name_bg, last_name_en, last_name_bg, display_name_en, display_name_bg,
                              member_type, status, chapter_id, is_fictional)
  values (tests.uid(p), p, 'Test', 'Тест', p, p, 'Test ' || p, 'Тест ' || p, 'advisor', 'active', 'c0a00000-0000-4000-8000-000000000002', true);
  insert into public.role_assignments (user_id, role, scope_level, source) values (tests.uid(p), p_role, p_level, 'manual');
  return tests.uid(p);
end $$;
create function pg_temp.xrow(n int, ref text, dem text, chapter text, pos text, status text default 'active') returns jsonb language sql as $$
  select jsonb_strip_nulls(jsonb_build_object('rowNo', n, 'externalRef', ref, 'demId', dem, 'firstName', 'Fictional', 'lastName', 'Nobody',
           'birthDate', '1990-05-05', 'chapterCode', chapter, 'positionCode', pos, 'memberType', 'active', 'registryStatus', status))
$$;
create function pg_temp.waiting(u uuid) returns int language sql as $$
  select count(*)::int from public.notifications n where n.user_id = u and n.title ->> 'key' = 'admin.notifications.importWaiting.title'
$$;
-- a snapshot of everything an apply or a mapping would change
create function pg_temp.snap() returns text language sql as $$
  select (select count(*) from public.audit_log) || '/' || (select count(*) from public.role_assignments) || '/' ||
         (select count(*) from public.registry_people) || '/' || (select count(*) from public.notifications) || '/' ||
         (select count(*) from public.registry_exceptions where status = 'open')
$$;

select pg_temp.mk('syn-ed', 'exec_director');
select pg_temp.mk('syn-rep', 'nat_rep');
select pg_temp.mk('syn-sys2', 'sysadmin', 'system');

-- ---- the seeded open import is discarded so a new one can start ------------------------------------------------------------
select is(pg_temp.call('u-admin', $$ public.registry_import_discard('60000000-0000-4000-8000-000000000303') $$) ->> 'status', 'discarded', 'the seeded open import is discarded');

-- ---- the Executive Director stages and checks -------------------------------------------------------------------------------
select is(jsonb_typeof(pg_temp.call('syn-ed', $$ public.registry_status() $$)), 'object', 'an Executive Director reads the registry status');
select is(jsonb_typeof(pg_temp.call('syn-ed', $$ public.list_registry_imports() $$)), 'array', 'an Executive Director lists imports');
select is(jsonb_typeof(pg_temp.call('syn-ed', $$ public.list_registry_exceptions() $$)), 'array', 'an Executive Director lists exceptions');
create temp table imp on commit drop as
  select (tests.rows_as('syn-ed', format($$ select public.registry_import_create('ed.csv', %L, 5, null) as id $$, repeat('d', 64))) -> 0 ->> 'id')::uuid as id;
select is((select count(*)::int from public.audit_log where action = 'sync.started' and entity_id = (select id::text from imp)), 1, 'an Executive Director creates an import (one sync.started row)');
select is(jsonb_typeof(pg_temp.call('syn-ed', format($$ public.get_registry_import(%L) $$, (select id from imp)))), 'object', 'an Executive Director reads the import');
select is((tests.rows_as('syn-ed', format($$ select public.registry_import_stage(%L, %L::jsonb) as n $$, (select id from imp), (
  select jsonb_build_array(
    pg_temp.xrow(1, 'G-1', 'DEM-BG-9501', 'CH-01', 'CH_UNMAPPED_X'),
    pg_temp.xrow(2, 'G-2', 'DEM-BG-9502', 'CH-99', 'CH_ORATOR'),
    pg_temp.xrow(3, 'G-3', 'DEM-BG-9503', 'CH-01', 'CH_ORATOR', status => 'left'),
    pg_temp.xrow(4, 'G-4', 'DEM-BG-9504', 'CH-01', 'CH_ORATOR'),
    pg_temp.xrow(5, 'G-5', 'DEM-BG-9505', 'CH-98', 'CH_ORATOR'))::text))) -> 0 ->> 'n')::int, 5, 'an Executive Director stages five rows');

-- a refused or failed validation notifies nobody
select is(pg_temp.hint('u-national-officer', format($$ select public.registry_import_validate(%L) $$, (select id from imp))), 'permission_denied', 'a national coordinator cannot validate');
select is(pg_temp.hint('syn-rep', format($$ select public.registry_import_validate(%L) $$, (select id from imp))), 'permission_denied', 'a national representative cannot validate');
select is(pg_temp.hint('u-admin', $$ select public.registry_import_validate('60000000-0000-4000-8000-000000000303') $$), 'invalid_transition', 'validating a discarded import is refused');
select is((select count(*)::int from public.notifications where title ->> 'key' = 'admin.notifications.importWaiting.title'), 0, 'no notification after refused validations');

-- first validation
create temp table val on commit drop as select pg_temp.call('syn-ed', format($$ public.registry_import_validate(%L) $$, (select id from imp))) as r;
select is((select status from public.registry_imports where id = (select id from imp)), 'validated', 'an Executive Director validates the import');
select is((select count(*)::int from public.audit_log where action = 'sync.validated' and entity_id = (select id::text from imp)), 1, 'one sync.validated audit row');
select is(pg_temp.waiting(tests.uid('u-admin')), 1, 'the system administrator is notified once');
select is(pg_temp.waiting(tests.uid('syn-sys2')), 1, 'the second system administrator is notified once');
select is(pg_temp.waiting(tests.uid('syn-ed')) + pg_temp.waiting(tests.uid('syn-rep')) + pg_temp.waiting(tests.uid('u-national-officer')) + pg_temp.waiting(tests.uid('x-nat-officer')), 0, 'nobody else is notified (not the caller)');
select is((select count(*)::int from public.notifications where title ->> 'key' = 'admin.notifications.importWaiting.title'), 2, 'exactly the two administrators are notified');
select is((select category from public.notifications where user_id = tests.uid('u-admin') and title ->> 'key' = 'admin.notifications.importWaiting.title'), 'system', 'the category is system');
select is((select body ->> 'key' from public.notifications where user_id = tests.uid('u-admin') and title ->> 'key' = 'admin.notifications.importWaiting.title'), 'admin.notifications.importWaiting.body', 'the body key is importWaiting.body');
select is((select title -> 'params' from public.notifications where user_id = tests.uid('u-admin') and title ->> 'key' = 'admin.notifications.importWaiting.title'), (select jsonb_build_object('rows', 5, 'exceptions', (r ->> 'exceptionCount')::int) from val), 'the params are the two counts only');
select is((select link ->> 'entityType' from public.notifications where user_id = tests.uid('u-admin') and title ->> 'key' = 'admin.notifications.importWaiting.title'), 'sync_job', 'the link has entity type sync_job');
select is((select link ->> 'entityId' from public.notifications where user_id = tests.uid('u-admin') and title ->> 'key' = 'admin.notifications.importWaiting.title'), (select id::text from imp), 'the link has the import id');
select is((select dedupe_key from public.notifications where user_id = tests.uid('u-admin') and title ->> 'key' = 'admin.notifications.importWaiting.title'), 'registry-import-waiting:' || (select id::text from imp), 'the dedupe key names the import');
select is((select count(*)::int from public.notifications where title ->> 'key' = 'admin.notifications.importWaiting.title' and (title::text || body::text || coalesce(link::text, '')) ~* '(nobody|fictional|@|1990)'), 0, 'the notification carries no name, birth date or e-mail');
-- re-validation
select is(pg_temp.call('syn-ed', format($$ public.registry_import_validate(%L) $$, (select id from imp))) ->> 'planHash', (select r ->> 'planHash' from val), 're-validating a validated import gives the same plan hash');
select is((select count(*)::int from public.notifications where title ->> 'key' = 'admin.notifications.importWaiting.title'), 2, 're-validation notifies nobody again');

-- apply is refused
create temp table before_apply on commit drop as select pg_temp.snap() as s;
select is(pg_temp.hint('syn-ed', format($$ select public.registry_import_apply(%L, %L) $$, (select id from imp), (select r ->> 'planHash' from val))), 'permission_denied', 'an Executive Director cannot apply an import');
select ok(tests.throws_code('syn-ed', format($$ select public.registry_import_apply(%L, %L) $$, (select id from imp), (select r ->> 'planHash' from val)), 'PT403'), 'the refusal is PT403');
select ok(tests.throws_code('syn-ed', format($$ select public.registry_import_apply(%L, %L, '70000000-0000-4000-8000-0000000000a1') $$, (select id from imp), (select r ->> 'planHash' from val)), 'PT403'), 'a request id does not get past the gate');
select ok(tests.throws_code('syn-ed', format($$ select public.registry_import_apply(%L, %L, '70000000-0000-4000-8000-0000000000a1') $$, (select id from imp), (select r ->> 'planHash' from val)), 'PT403'), 'a replayed request id is refused again');
select ok(tests.throws_code('syn-ed', format($$ select public.registry_import_apply(%L, %L) $$, (select id from imp), repeat('0', 64)), 'PT403'), 'a wrong plan hash is refused as PT403 before the stale check');
select is((select status from public.registry_imports where id = (select id from imp)), 'validated', 'the import stays validated');
select is(pg_temp.snap(), (select s from before_apply), 'a refused apply writes no audit row, role, registry person or notification');

-- map_position is refused; the other resolutions work
create temp table ex on commit drop as
  select kind, id, external_ref from public.registry_exceptions where status = 'open' and import_id = (select id from imp);
select ok(exists (select 1 from ex where kind = 'unmapped_position') and exists (select 1 from ex where kind = 'unknown_chapter') and exists (select 1 from ex where kind = 'left_registry'),
  'the import raised unmapped_position, unknown_chapter and left_registry exceptions');
create temp table before_map on commit drop as select pg_temp.snap() as s;
select is(pg_temp.hint('syn-ed', format($$ select public.resolve_registry_exception(%L, 'map_position', 'A note', '60000000-0000-4000-8000-000000000004') $$, (select id from ex where kind = 'unmapped_position'))), 'permission_denied', 'an Executive Director cannot map a position');
select ok(tests.throws_code('syn-ed', format($$ select public.resolve_registry_exception(%L, 'map_position', 'A note') $$, (select id from ex where kind = 'unmapped_position')), 'PT403'), 'the refusal is PT403');
select is(pg_temp.snap(), (select s from before_map), 'a refused map_position writes nothing');
select is((select status from public.registry_exceptions where id = (select id from ex where kind = 'unmapped_position')), 'open', 'and leaves the exception open');
select is(pg_temp.call('syn-ed', format($$ public.resolve_registry_exception(%L, 'keep_local', 'Keep the local record') $$, (select id from ex where kind = 'unmapped_position'))) ->> 'status', 'resolved', 'an Executive Director resolves with keep_local');
select is(pg_temp.call('syn-ed', format($$ public.resolve_registry_exception(%L, 'assign_chapter', 'CH-99 is the Varna chapter', null, 'c0a00000-0000-4000-8000-000000000004') $$, (select id from ex where external_ref = 'G-2'))) ->> 'status', 'resolved', 'an Executive Director resolves with assign_chapter');
select is(pg_temp.call('syn-ed', format($$ public.resolve_registry_exception(%L, 'manual', 'Checked by hand') $$, (select id from ex where kind = 'left_registry'))) ->> 'status', 'resolved', 'an Executive Director resolves with manual');
select is((select count(*)::int from public.audit_log where action = 'sync.exception_resolved' and actor_id = tests.uid('syn-ed')), 4, 'the resolutions wrote their audit rows (three exceptions and the chapter code)');
select is(pg_temp.call('syn-ed', format($$ public.ignore_registry_exception(%L, 'Not relevant') $$, (select id from ex where external_ref = 'G-5'))) ->> 'status', 'ignored', 'an Executive Director ignores an exception');
select is(pg_temp.call('syn-ed', format($$ public.registry_import_discard(%L) $$, (select id from imp))) ->> 'status', 'discarded', 'an Executive Director discards the import');
select is((select count(*)::int from public.audit_log where action = 'sync.discarded' and entity_id = (select id::text from imp)), 1, 'one sync.discarded audit row');

-- ---- the National Secretary ------------------------------------------------------------------------------------------------
select is(jsonb_typeof(pg_temp.call('x-nat-officer', $$ public.registry_status() $$)), 'object', 'a National Secretary reads the registry status');
select is(jsonb_typeof(pg_temp.call('x-nat-officer', $$ public.list_registry_imports() $$)), 'array', 'a National Secretary lists imports');
create temp table imp2 on commit drop as
  select (tests.rows_as('x-nat-officer', format($$ select public.registry_import_create('ns.csv', %L, 2, null) as id $$, repeat('c', 64))) -> 0 ->> 'id')::uuid as id;
select is((tests.rows_as('x-nat-officer', format($$ select public.registry_import_stage(%L, %L::jsonb) as n $$, (select id from imp2), (
  select jsonb_build_array(
    pg_temp.xrow(1, 'N-1', 'DEM-BG-9511', 'CH-01', 'CH_UNMAPPED_X'),
    pg_temp.xrow(2, 'N-2', 'DEM-BG-9512', 'CH-01', 'CH_ORATOR'))::text))) -> 0 ->> 'n')::int, 2, 'a National Secretary stages rows');
create temp table val2 on commit drop as select pg_temp.call('x-nat-officer', format($$ public.registry_import_validate(%L) $$, (select id from imp2))) as r;
select is(pg_temp.waiting(tests.uid('u-admin')), 2, 'a National Secretary''s validation notifies the administrator (a second import)');
select is(pg_temp.waiting(tests.uid('syn-sys2')), 2, 'and the second administrator');
select is((select count(*)::int from public.notifications where user_id = tests.uid('x-nat-officer') and title ->> 'key' = 'admin.notifications.importWaiting.title'), 0, 'and not the caller');
create temp table before_ns on commit drop as select pg_temp.snap() as s;
select is(pg_temp.hint('x-nat-officer', format($$ select public.registry_import_apply(%L, %L) $$, (select id from imp2), (select r ->> 'planHash' from val2))), 'permission_denied', 'a National Secretary cannot apply an import');
select ok(tests.throws_code('x-nat-officer', format($$ select public.registry_import_apply(%L, %L, '70000000-0000-4000-8000-0000000000a2') $$, (select id from imp2), (select r ->> 'planHash' from val2)), 'PT403'), 'the same with a request id');
select is(pg_temp.hint('x-nat-officer', format($$ select public.resolve_registry_exception(%L, 'map_position', 'A note') $$, (select id from public.registry_exceptions where import_id = (select id from imp2) and kind = 'unmapped_position'))), 'permission_denied', 'a National Secretary cannot map a position');
select is(pg_temp.snap(), (select s from before_ns), 'nothing is written by the refusals');
select is((select status from public.registry_imports where id = (select id from imp2)), 'validated', 'the import stays validated');
select is(pg_temp.call('x-nat-officer', format($$ public.resolve_registry_exception(%L, 'keep_local', 'Keep the local record') $$, (select id from public.registry_exceptions where import_id = (select id from imp2) and kind = 'unmapped_position'))) ->> 'status', 'resolved', 'a National Secretary resolves with keep_local');
select is(pg_temp.call('x-nat-officer', format($$ public.registry_import_discard(%L) $$, (select id from imp2))) ->> 'status', 'discarded', 'a National Secretary discards the import');

-- a count mismatch notifies nobody
create temp table imp3 on commit drop as
  select (tests.rows_as('syn-ed', format($$ select public.registry_import_create('mm.csv', %L, 3, null) as id $$, repeat('b', 64))) -> 0 ->> 'id')::uuid as id;
select ok(tests.throws_code('syn-ed', format($$ select public.registry_import_validate(%L) $$, (select id from imp3)), 'PT422', 'admin.errors.rowCountMismatch'), 'a count mismatch gives PT422');
select is((select count(*)::int from public.notifications where title ->> 'key' = 'admin.notifications.importWaiting.title'), 4, 'and notifies nobody');
-- the administrator validates and applies as before; their own validation notifies nobody
select is(pg_temp.call('u-admin', format($$ public.registry_import_discard(%L) $$, (select id from imp3))) ->> 'status', 'discarded', 'the administrator discards the mismatched import');
create temp table imp4 on commit drop as
  select (tests.rows_as('u-admin', format($$ select public.registry_import_create('adm.csv', %L, 2, null) as id $$, repeat('a', 64))) -> 0 ->> 'id')::uuid as id;
select is((tests.rows_as('u-admin', format($$ select public.registry_import_stage(%L, %L::jsonb) as n $$, (select id from imp4), (
  select jsonb_build_array(
    pg_temp.xrow(1, 'A-1', 'DEM-BG-9521', 'CH-01', 'CH_UNMAPPED_X'),
    pg_temp.xrow(2, 'A-2', 'DEM-BG-9522', 'CH-01', 'CH_ORATOR'))::text))) -> 0 ->> 'n')::int, 2, 'the administrator stages rows');
create temp table val4 on commit drop as select pg_temp.call('u-admin', format($$ public.registry_import_validate(%L) $$, (select id from imp4))) as r;
select is((select count(*)::int from public.notifications where title ->> 'key' = 'admin.notifications.importWaiting.title'), 4, 'the administrator''s own validation notifies nobody');
select is(pg_temp.call('syn-sys2', format($$ public.registry_import_validate(%L) $$, (select id from imp4))) ->> 'planHash', (select r ->> 'planHash' from val4), 'a second administrator re-validates (no notification)');
select is(pg_temp.call('u-admin', format($$ public.resolve_registry_exception(%L, 'keep_local', 'Keep the local record') $$, (select id from public.registry_exceptions where import_id = (select id from imp4) and kind = 'unmapped_position'))) ->> 'status', 'resolved', 'the administrator resolves an exception');
create temp table val4b on commit drop as select pg_temp.call('u-admin', format($$ public.registry_import_validate(%L) $$, (select id from imp4))) as r;
select is(pg_temp.call('u-admin', format($$ public.registry_import_apply(%L, %L) $$, (select id from imp4), (select r ->> 'planHash' from val4b))) ->> 'jobId', (select id::text from imp4), 'the administrator applies the import');
select is((select status from public.registry_imports where id = (select id from imp4)), 'applied', 'the import is applied');
select is((select count(*)::int from public.audit_log where action = 'sync.completed' and entity_id = (select id::text from imp4)), 1, 'one sync.completed audit row');
-- map_position still works for the administrator
select is(pg_temp.call('u-admin', $$ public.resolve_registry_exception('60000000-0000-4000-8000-000000000405', 'manual', 'Checked by hand') $$) ->> 'status', 'resolved', 'the administrator resolves a seeded exception');
select ok(tests.throws_code('u-admin', $$ select public.resolve_registry_exception('60000000-0000-4000-8000-000000000405', 'map_position', 'A note') $$, 'PT409'), 'the administrator reaches the M3 checks after the gate (closed exception gives PT409)');

-- ---- others -----------------------------------------------------------------------------------------------------------------
select is(pg_temp.hint('syn-rep', $$ select public.registry_status() $$), 'permission_denied', 'a National Representative alone cannot read the status');
select is(pg_temp.hint('syn-rep', format($$ select public.registry_import_create('r.csv', %L, 1) $$, repeat('a', 64))), 'permission_denied', 'a National Representative cannot create an import');
select is(pg_temp.hint('syn-rep', format($$ select public.registry_import_apply(gen_random_uuid(), %L) $$, repeat('a', 64))), 'permission_denied', 'a National Representative cannot apply');
select is(pg_temp.hint('u-national-officer', $$ select public.list_registry_exceptions() $$), 'permission_denied', 'a National Coordinator cannot list exceptions');
select is(pg_temp.hint('u-national-officer', $$ select public.resolve_registry_exception(gen_random_uuid(), 'map_position', 'A note') $$), 'permission_denied', 'a National Coordinator cannot map a position');
select is(pg_temp.hint('u-member', $$ select public.registry_status() $$), 'permission_denied', 'a member cannot read the status');
select is(pg_temp.hint('u-member', format($$ select public.registry_import_apply(gen_random_uuid(), %L) $$, repeat('a', 64))), 'permission_denied', 'a member cannot apply');
select ok(tests.throws_code('anon', format($$ select public.registry_import_apply(gen_random_uuid(), %L) $$, repeat('a', 64)), '42501'), 'anon cannot execute registry_import_apply');
select ok(tests.throws_code('anon', $$ select public.resolve_registry_exception(gen_random_uuid(), 'map_position', 'A note') $$, '42501'), 'anon cannot execute resolve_registry_exception');
select ok(tests.throws_code('anon', $$ select public.registry_import_validate(gen_random_uuid()) $$, '42501'), 'anon cannot execute registry_import_validate');
select is(pg_temp.hint('syn-ed', $$ select public.reapply_position_mappings() $$), 'permission_denied', 'an Executive Director cannot re-apply mappings (role.mapping.manage)');

-- ---- the functions ----------------------------------------------------------------------------------------------------------
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname in ('registry_import_apply', 'resolve_registry_exception', 'registry_import_validate')
              and p.prosecdef and p.proconfig @> array['search_path=""']), 3, 'the three replaced functions are security definer with search_path pinned');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname in ('registry_import_apply', 'resolve_registry_exception', 'registry_import_validate')
              and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')), 3, 'authenticated may execute them and anon may not');
select is(internal.audit_verify(), null, 'the audit chain verifies');

select * from finish();
rollback;
