-- Admin registry import: create, stage, validate, apply, discard, the exception resolution, the reads
-- and the purge. The system administrator, the Executive Director and the National Secretary hold
-- integration.manage / integration.read (national scope); every other persona gets PT403 (or zero rows).
-- The seed holds one open (validated) import, two closed ones and five open exceptions; the lifecycle below discards the open one first.
begin;
select plan(98);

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
-- one staged row for a persona (DeM ID, birth date and last name come from the member record)
create function pg_temp.prow(n int, persona text, ref text, pos text, wrong_birth boolean default false, wrong_last boolean default false) returns jsonb language sql as $$
  select jsonb_build_object('rowNo', n, 'externalRef', ref, 'demId', upper(m.dem_id), 'firstName', 'Fictional',
           'lastName', case when wrong_last then 'Wrongname' else m.last_name_en end,
           'birthDate', to_char(p.birth_date + case when wrong_birth then 1 else 0 end, 'YYYY-MM-DD'), 'chapterCode', 'CH-01',
           'positionCode', pos, 'positionTitleEn', 'Title', 'positionTitleBg', 'Заглавие', 'memberType', 'active',
           'parentalConsentDate', '2025-01-01', 'registryStatus', 'active')
    from public.members m join public.member_private p using (user_id) where m.user_id = tests.uid(persona)
$$;
create function pg_temp.xrow(n int, ref text, dem text, chapter text, pos text, birth text default '1990-05-05', consent text default null, status text default 'active') returns jsonb language sql as $$
  select jsonb_strip_nulls(jsonb_build_object('rowNo', n, 'externalRef', ref, 'demId', dem, 'firstName', 'Fictional', 'lastName', 'Nobody',
           'birthDate', birth, 'chapterCode', chapter, 'positionCode', pos, 'memberType', 'active', 'parentalConsentDate', consent, 'registryStatus', status))
$$;

-- ---- who may use the registry -------------------------------------------------------------------------------------------------
select ok(tests.throws_code('anon', $$ select public.registry_status() $$, '42501'), 'anon cannot read the registry status');
select ok(tests.throws_code('anon', $$ select public.registry_import_create('a.csv', repeat('a', 64), 1) $$, '42501'), 'anon cannot create an import');
select ok(tests.throws_code('anon', $$ select * from public.registry_imports $$, '42501'), 'anon cannot read registry_imports');
select is(pg_temp.hint('u-s12', $$ select public.registry_status() $$), 'permission_denied', 'a chapter chairman cannot read the registry status');
select is(pg_temp.hint('u-national-officer', $$ select public.list_registry_imports() $$), 'permission_denied', 'a national coordinator cannot list imports');
select is(jsonb_typeof(pg_temp.call('x-nat-officer', $$ public.list_registry_exceptions() $$)), 'array', 'a national secretary can list exceptions');
select is(pg_temp.hint('u-officer', format($$ select public.registry_import_create('a.csv', %L, 1) $$, repeat('a', 64))), 'permission_denied', 'a chapter secretary cannot create an import');
select is(pg_temp.hint('u-s12', format($$ select public.registry_import_apply(gen_random_uuid(), %L) $$, repeat('a', 64))), 'permission_denied', 'a chapter chairman cannot apply an import');
select is(pg_temp.hint('u-s12', $$ select public.registry_import_discard(gen_random_uuid()) $$), 'permission_denied', 'a chapter chairman cannot discard an import');
select is(pg_temp.hint('u-national-officer', $$ select public.ignore_registry_exception(gen_random_uuid(), 'A note') $$), 'permission_denied', 'a national coordinator cannot ignore an exception');
select is(pg_temp.hint('u-s12', $$ select public.resolve_registry_exception(gen_random_uuid(), 'manual', 'A note') $$), 'permission_denied', 'a chapter chairman cannot resolve an exception');
select ok(tests.throws_code('x-locked-suspended', $$ select public.registry_status() $$, 'PT403'), 'a locked role holder cannot read the registry status');
select is(tests.rows_as('u-s12', $$ select id from public.registry_imports $$), '[]'::jsonb, 'a chapter chairman reads no import row');
select is(tests.rows_as('u-national-officer', $$ select id from public.registry_exceptions $$), '[]'::jsonb, 'a national coordinator reads no exception row');
select is(tests.rows_as('u-s12', $$ select dem_id from public.registry_people $$), '[]'::jsonb, 'a chapter chairman reads no registry person');
select ok(jsonb_array_length(tests.rows_as('x-nat-officer', $$ select code from public.registry_chapter_codes $$)) > 0, 'a national secretary reads the chapter codes');
select is(jsonb_array_length(tests.rows_as('u-admin', $$ select id from public.registry_imports $$)), 3, 'the administrator reads the three seeded imports');
select ok(tests.throws_code('u-admin', $$ select * from public.registry_import_rows $$, '42501'), 'registry_import_rows is unreadable even for the administrator');
select ok(tests.throws_code('u-admin', $$ insert into public.registry_imports (filename, file_sha256) values ('x.csv', repeat('a', 64)) $$, '42501'), 'a direct insert into registry_imports is refused');

-- ---- one import at a time ----------------------------------------------------------------------------------------------------
select ok(tests.throws_code('u-admin', format($$ select public.registry_import_create('b.csv', %L, 1) $$, repeat('b', 64)), 'PT409', 'admin.errors.importRunning'),
  'a second open import gives PT409 importRunning (the seeded validated import is open)');

-- ---- discard the seeded import ------------------------------------------------------------------------------------------------
select is((select count(*)::int from public.registry_import_rows where import_id = '60000000-0000-4000-8000-000000000303'), 3, 'the seeded import has three staged rows');
select is(pg_temp.call('u-admin', $$ public.registry_import_discard('60000000-0000-4000-8000-000000000303') $$), '{"id": "60000000-0000-4000-8000-000000000303", "status": "discarded"}'::jsonb, 'discard returns the id and the status');
select is((select count(*)::int from public.registry_import_rows where import_id = '60000000-0000-4000-8000-000000000303'), 0, 'discard purges the staged rows');
select is((select count(*)::int from public.audit_log where action = 'sync.discarded' and entity_type = 'sync_job' and entity_id = '60000000-0000-4000-8000-000000000303'), 1, 'one sync.discarded audit row');
select is(pg_temp.hint('u-admin', $$ select public.registry_import_discard('60000000-0000-4000-8000-000000000303') $$), 'invalid_transition', 'a discarded import cannot be discarded again');

-- ---- create and stage --------------------------------------------------------------------------------------------------------
create temp table imp on commit drop as
  select (tests.rows_as('u-admin', format($$ select public.registry_import_create('registry-test.csv', %L, 9, null) as id $$, repeat('e', 64))) -> 0 ->> 'id')::uuid as id;
select is((select status from public.registry_imports where id = (select id from imp)), 'staging', 'a new import is staging');
select is((select count(*)::int from public.audit_log where action = 'sync.started' and entity_id = (select id::text from imp)), 1, 'one sync.started audit row');
select ok(tests.throws_code('u-admin', format($$ select public.registry_import_create('c.csv', 'nothex', 1) $$), 'PT422'), 'a malformed hash gives PT422');
select ok(tests.throws_code('u-admin', format($$ select public.registry_import_stage(%L, jsonb_build_array(%L::jsonb || '{"email":"a@b.example"}')) $$, (select id from imp), pg_temp.prow(1, 'x-adult-member', 'REG-30001', 'CH_TREASURER')), 'PT422'),
  'staging rejects an email key');
select ok(tests.throws_code('u-admin', format($$ select public.registry_import_stage(%L, jsonb_build_array(%L::jsonb || '{"phone":"+359000000"}')) $$, (select id from imp), pg_temp.prow(1, 'x-adult-member', 'REG-30001', 'CH_TREASURER')), 'PT422'),
  'staging rejects a phone key');
select ok(tests.throws_code('u-admin', format($$ select public.registry_import_stage(%L, jsonb_build_array(%L::jsonb || '{"nickname":"x"}')) $$, (select id from imp), pg_temp.prow(1, 'x-adult-member', 'REG-30001', 'CH_TREASURER')), 'PT422'),
  'staging rejects an unknown key');
select ok(tests.throws_code('u-admin', format($$ select public.registry_import_stage(%L, %L::jsonb) $$, (select id from imp), (select jsonb_agg(pg_temp.xrow(g, 'R' || g, 'DEM-BG-95' || g, 'CH-01', 'CH_ORATOR'))::text from generate_series(1, 10) g)), 'PT422', 'admin.errors.rowCountExceeded'),
  'staging more rows than declared gives PT422 rowCountExceeded');
select is((tests.rows_as('u-admin', format($$ select public.registry_import_stage(%L, %L::jsonb) as n $$, (select id from imp), (
  select jsonb_build_array(
    pg_temp.prow(1, 'x-adult-member', 'REG-30001', 'CH_TREASURER'),
    pg_temp.prow(2, 'x-senior', 'REG-30002', 'CH_SECRETARY', wrong_birth => true),
    pg_temp.prow(3, 'u-s06', 'REG-30003', 'CH_JUNIOR_COUNCILOR', wrong_last => true),
    pg_temp.xrow(4, 'REG-30004', 'DEM-BG-9200', 'CH-01', 'CH_UNMAPPED_X'),
    pg_temp.xrow(5, 'REG-30005', 'DEM-BG-9201', 'CH-01', 'CH_ORATOR', status => 'left'),
    pg_temp.xrow(6, 'REG-30006', 'DEM-BG-9202', 'CH-01', 'CH_ORATOR', birth => '2015-01-01'),
    pg_temp.xrow(7, 'REG-30007', 'DEM-BG-9203', 'CH-99', 'CH_ORATOR'),
    pg_temp.xrow(8, 'REG-30008', 'DEM-BG-9204', 'CH-01', 'CH_ORATOR'),
    pg_temp.xrow(9, 'REG-30009', 'DEM-BG-9204', 'CH-01', 'CH_ORATOR'))::text))) -> 0 ->> 'n')::int, 9, 'a valid batch stages nine rows');
select is((select count(*)::int from public.registry_import_rows where import_id = (select id from imp)), 9, 'the rows are staged');
select ok(tests.throws_code('u-admin', format($$ select public.registry_import_stage(%L, jsonb_build_array(%L::jsonb)) $$, (select id from imp), pg_temp.xrow(1, 'REG-X', 'DEM-BG-9300', 'CH-01', 'CH_ORATOR')), 'PT422'),
  'staging past the declared row count gives PT422');
select ok(tests.throws_code('u-admin', format($$ select public.registry_import_apply(%L, %L) $$, (select id from imp), repeat('0', 64)), 'PT409', 'admin.errors.planStale'), 'apply before validation gives PT409 planStale');

-- ---- validate ----------------------------------------------------------------------------------------------------------------
create temp table val on commit drop as select pg_temp.call('u-admin', format($$ public.registry_import_validate(%L) $$, (select id from imp)) ) as r;
select is(tests.keys((select r from val)), array['counts','exceptionCount','importId','planHash'], 'validate returns the plan summary keys');
select is((select r -> 'counts' from val), '{"imported": 1, "updated": 3, "unchanged": 0, "deactivated": 1}'::jsonb, 'the plan counts imported, updated, unchanged and left');
select is((select (r ->> 'exceptionCount')::int from val), 6, 'six open exceptions are raised for the file');
select is((select string_agg(kind, ',' order by kind) from public.registry_exceptions where import_id = (select id from imp) and status = 'open'),
  'duplicate_member,duplicate_member,left_registry,missing_consent,unknown_chapter,unmapped_position', 'duplicate, left, consent, chapter and position exceptions');
select is((select status from public.registry_imports where id = (select id from imp)), 'validated', 'the import is validated');
select is((select count(*)::int from public.audit_log where action = 'sync.validated' and entity_id = (select id::text from imp)), 1, 'one sync.validated audit row');
select is(pg_temp.call('u-admin', format($$ public.registry_import_validate(%L) $$, (select id from imp))) ->> 'planHash', (select r ->> 'planHash' from val), 'validating again gives the same plan hash');

-- ---- a changed mapping makes the plan stale ----------------------------------------------------------------------------------
select is((pg_temp.call('u-admin', $$ public.update_position_mapping('60000000-0000-4000-8000-000000000007', '{"positionCode":"CH_CHAPLAIN","positionTitle":{"en":"Chaplain","bg":"Капелан"},"role":null,"scopeLevel":"chapter","priority":51,"active":true,"notes":""}'::jsonb) $$) ->> 'priority')::int, 51, 'a mapping is changed after validation');
select ok(tests.throws_code('u-admin', format($$ select public.registry_import_apply(%L, %L) $$, (select id from imp), (select r ->> 'planHash' from val)), 'PT409', 'admin.errors.planStale'), 'an apply with the old plan hash gives PT409 planStale');
select is((select status from public.registry_imports where id = (select id from imp)), 'validated', 'a stale apply leaves the import validated');
create temp table val2 on commit drop as select pg_temp.call('u-admin', format($$ public.registry_import_validate(%L) $$, (select id from imp))) as r;
select isnt((select r ->> 'planHash' from val2), (select r ->> 'planHash' from val), 'validating again after the change gives a new plan hash');
select ok(tests.throws_code('u-admin', format($$ select public.registry_import_apply(%L, %L) $$, (select id from imp), repeat('0', 64)), 'PT409', 'admin.errors.planStale'), 'a made-up plan hash gives PT409 planStale');

-- ---- apply -------------------------------------------------------------------------------------------------------------------
create temp table before_counts on commit drop as
  select (select count(*) from public.members) as members, (select count(*) from auth.users) as users,
         (select count(*) from public.members where status = 'suspended') as suspended;
create temp table applied on commit drop as
  select pg_temp.call('u-admin', format($$ public.registry_import_apply(%L, %L) $$, (select id from imp), (select r ->> 'planHash' from val2))) as r;
select is(tests.keys((select r from applied)), array['counts','errors','jobId','positionChanges','roleChanges'], 'apply returns the SyncResult keys');
select is((select status from public.registry_imports where id = (select id from imp)), 'applied', 'the import is applied');
select is((select purge_after from public.registry_imports where id = (select id from imp)), '2026-07-01T00:00:00Z'::timestamptz, 'the staged rows are kept for 30 days');
select is((select count(*)::int from public.audit_log where action = 'sync.completed' and entity_id = (select id::text from imp)), 1, 'one sync.completed audit row');
select is((select count(*)::int from public.role_assignments where user_id = tests.uid('x-adult-member') and source = 'mapping' and role = 'ch_treas' and ended_at is null), 1, 'the genuine member gets the mapped role');
select is((select count(*)::int from public.role_assignments where user_id in (tests.uid('x-senior'), tests.uid('u-s06')) and source = 'mapping' and ended_at is null), 0, 'an impostor with a wrong birth date or last name gets no role');
select is((select count(*)::int from public.registry_exceptions where kind = 'identity_mismatch' and status = 'open' and external_ref in ('REG-30002', 'REG-30003')), 2, 'the identity mismatches are exceptions');
select is((select count(*)::int from public.registry_people where dem_id = 'DEM-BG-9200' and position_code = 'CH_UNMAPPED_X'), 1, 'a new registrant is added to registry_people');
select is((select registry_status from public.registry_people where dem_id = 'DEM-BG-9201'), 'left', 'a registrant who left is recorded as left');
select is((select count(*)::int from public.registry_people where dem_id in ('DEM-BG-9202', 'DEM-BG-9203', 'DEM-BG-9204')), 0, 'skipped rows (consent, chapter, duplicate) are not imported');
select is((select count(*)::int from public.registry_import_changes where import_id = (select id from imp) and kind = 'role' and to_role = 'ch_treas'), 1, 'one role change is recorded');
select is((select count(*) from public.members) || '/' || (select count(*) from auth.users) || '/' || (select count(*) from public.members where status = 'suspended'),
  (select members || '/' || users || '/' || suspended from before_counts), 'apply creates no account, edits no member and suspends nobody');
select ok(tests.notified(tests.uid('x-adult-member'), 'messages.notifications.positionUpdated'), 'the member whose position changed is notified');
select ok(tests.throws_code('u-admin', format($$ select public.registry_import_apply(%L, %L) $$, (select id from imp), (select r ->> 'planHash' from val2)), 'PT409', 'admin.errors.planStale'), 'an applied import cannot be applied again');
select is(pg_temp.hint('u-admin', format($$ select public.registry_import_discard(%L) $$, (select id from imp))), 'invalid_transition', 'an applied import cannot be discarded');

-- ---- reads -------------------------------------------------------------------------------------------------------------------
select is(tests.keys(pg_temp.call('u-admin', $$ public.registry_status() $$)), array['importedMemberCount','lastImportAt','lastImportStatus','openExceptionCount'], 'registry_status returns the IntegrationStatus keys');
select is(pg_temp.call('u-admin', $$ public.registry_status() $$) ->> 'lastImportStatus', 'applied', 'the last import is the applied one');
select is(tests.keys(pg_temp.call('u-admin', format($$ public.get_registry_import(%L) $$, (select id from imp)))), array['exceptions','job','result'], 'get_registry_import returns job, result and exceptions');
select is(tests.keys(pg_temp.call('u-admin', format($$ public.get_registry_import(%L) $$, (select id from imp))) -> 'job'), array['appliedAt','counts','filename','id','rowCount','status','uploadedAt','uploadedBy'], 'the job has the RegistryJob keys');
select is(tests.keys(pg_temp.call('u-admin', format($$ public.get_registry_import(%L) $$, (select id from imp))) -> 'exceptions' -> 0), array['createdAt','details','externalRef','id','jobId','kind','resolution','status'], 'an exception has the RegistryException keys');
select is(pg_temp.call('u-admin', format($$ public.get_registry_import(%L) $$, (select id from imp)))::text ~* '(@|username|birth|nobody)', false, 'get_registry_import carries no email, username, birth date or staged name');
select is(jsonb_array_length(pg_temp.call('u-admin', $$ public.list_registry_imports() $$)), 4, 'list_registry_imports lists the four imports');
select is(pg_temp.call('u-admin', $$ public.list_registry_exceptions('open') $$)::text ~* '(@|username)', false, 'the exception list carries no email or username');
select ok(tests.throws_code('u-admin', $$ select public.list_registry_exceptions('nope') $$, 'PT422'), 'an unknown status filter gives PT422');
select ok(tests.throws_code('u-admin', $$ select public.get_registry_import(gen_random_uuid()) $$, 'PT404'), 'an unknown import gives PT404');

-- ---- resolve and ignore ------------------------------------------------------------------------------------------------------
create temp table ex on commit drop as
  select kind, id from public.registry_exceptions where status = 'open' and import_id = (select id from imp) and kind in ('unmapped_position', 'unknown_chapter', 'left_registry');
select ok(tests.throws_code('u-admin', format($$ select public.resolve_registry_exception(%L, 'manual', '') $$, (select id from ex where kind = 'unmapped_position')), 'PT422'), 'an empty note gives PT422');
select ok(tests.throws_code('u-admin', format($$ select public.resolve_registry_exception(%L, 'manual', %L) $$, (select id from ex where kind = 'unmapped_position'), repeat('x', 1001)), 'PT422'), 'a note over 1000 characters gives PT422');
select ok(tests.throws_code('u-admin', format($$ select public.resolve_registry_exception(%L, 'bogus', 'A note') $$, (select id from ex where kind = 'unmapped_position')), 'PT422'), 'an unknown action gives PT422');
select ok(tests.throws_code('u-admin', format($$ select public.resolve_registry_exception(%L, 'map_position', 'A note', '60000000-0000-4000-8000-000000000004') $$, (select id from ex where kind = 'unmapped_position')), 'PT422', 'admin.errors.mappingMismatch'),
  'mapping the wrong position code gives PT422 mappingMismatch');
select ok(tests.throws_code('u-admin', format($$ select public.resolve_registry_exception(%L, 'map_position', 'A note') $$, '60000000-0000-4000-8000-000000000405'), 'PT422'), 'an identity mismatch is never resolved into a role (map_position refused)');
select is(pg_temp.call('u-admin', format($$ public.resolve_registry_exception(%L, 'manual', 'Checked by hand') $$, '60000000-0000-4000-8000-000000000405')) ->> 'status', 'resolved', 'an identity mismatch resolves only manually');
select is((select count(*)::int from public.role_assignments where user_id = tests.uid('x-senior') and source = 'mapping' and ended_at is null), 0, 'and the manual resolution still grants no role');
select is(tests.keys(pg_temp.call('u-admin', format($$ public.resolve_registry_exception(%L, 'keep_local', 'Keep the local record') $$, (select id from ex where kind = 'unmapped_position'))) -> 'resolution'), array['action','mappingId','note','resolvedAt','resolvedBy'], 'a resolved exception carries the resolution keys');
select ok(tests.throws_code('u-admin', format($$ select public.resolve_registry_exception(%L, 'manual', 'Again') $$, (select id from ex where kind = 'unmapped_position')), 'PT409', 'admin.errors.exceptionClosed'), 'resolving a closed exception gives PT409 exceptionClosed');
select is(pg_temp.call('u-admin', format($$ public.resolve_registry_exception(%L, 'assign_chapter', 'CH-99 is the Varna chapter', null, 'c0a00000-0000-4000-8000-000000000004') $$, (select id from ex where kind = 'unknown_chapter'))) ->> 'status', 'resolved', 'assigning a chapter resolves the unknown_chapter exception');
select is((select chapter_id from public.registry_chapter_codes where code = 'CH-99'), 'c0a00000-0000-4000-8000-000000000004'::uuid, 'and registers the chapter code');
select is((select count(*)::int from public.audit_log where action = 'sync.exception_resolved' and entity_type = 'sync_exception' and entity_id in ('CH-99', (select id::text from ex where kind = 'unknown_chapter'))), 2, 'the code and the exception each write a sync.exception_resolved row');
create temp table ign on commit drop as select pg_temp.call('u-admin', format($$ public.ignore_registry_exception(%L, 'Not relevant', '70000000-0000-4000-8000-000000000001') $$, (select id from ex where kind = 'left_registry'))) as r;
select is((select r ->> 'status' from ign), 'ignored', 'ignore_registry_exception closes the exception as ignored');
select is(pg_temp.call('u-admin', format($$ public.ignore_registry_exception(%L, 'Not relevant', '70000000-0000-4000-8000-000000000001') $$, (select id from ex where kind = 'left_registry'))) ->> 'status', 'ignored', 'a replay returns the exception again');
select is((select count(*)::int from public.audit_log where action = 'sync.exception_ignored' and request_id = '70000000-0000-4000-8000-000000000001'), 1, 'and writes no second audit row');
select ok(tests.throws_code('u-admin', format($$ select public.ignore_registry_exception(%L, 'Not relevant') $$, (select id from ex where kind = 'left_registry')), 'PT409', 'admin.errors.exceptionClosed'), 'ignoring a closed exception gives PT409 exceptionClosed');
select ok(tests.throws_code('u-admin', format($$ select public.resolve_registry_exception(%L, 'manual', 'A note', null, null, '70000000-0000-4000-8000-000000000001') $$, '60000000-0000-4000-8000-000000000403'), 'PT409'), 'the same request id with another action gives PT409');

-- ---- purge and registry_person -----------------------------------------------------------------------------------------------
select is(internal.purge_registry_rows(), 0, 'nothing is purged before purge_after');
select is((select count(*)::int from public.registry_import_rows where import_id = (select id from imp)), 9, 'the staged rows of the applied import are still there');
update public.registry_imports set purge_after = '2026-05-01T00:00:00Z' where id = (select id from imp);
select is(internal.purge_registry_rows(), 9, 'rows past purge_after are purged');
select is((select count(*)::int from public.registry_import_rows where import_id = (select id from imp)), 0, 'and gone');
select is((select dem_id from internal.registry_person('dem-bg-9200')), 'DEM-BG-9200', 'registry_person returns the registry''s own DeM ID');
select is((select count(*)::int from internal.registry_person('DEM-BG-0000')), 0, 'registry_person returns nothing for an unknown DeM ID');
select is(has_function_privilege('authenticated', 'internal.registry_person(text)', 'execute'), false, 'internal.registry_person is not executable by authenticated');
select is(has_function_privilege('anon', 'public.registry_import_apply(uuid, text, uuid)', 'execute'), false, 'anon has no execute on registry_import_apply');

select * from finish();
rollback;
