-- Audit read RPCs: gates, scope, filters, paging, entity and member history, export, shapes and integrity.
begin;
select plan(62);

create function pg_temp.call(p text, q text) returns jsonb language sql as $$ select tests.rows_as(p, q) -> 0 -> 'v' $$;
create function pg_temp.list(q text) returns jsonb language sql as $$
  select pg_temp.call('u-admin', format('select public.audit_list(%L::jsonb) as v', q)) $$;

-- gate
select is((pg_temp.list('{}') ->> 'total')::int, (select count(*)::int from public.audit_log), 'the sysadmin sees every audit row');
select is(tests.keys(pg_temp.list('{}')), array['items', 'page', 'pageSize', 'total'], 'audit_list returns {items, total, page, pageSize}');
select is((pg_temp.list('{}') ->> 'pageSize')::int, 25, 'the default page size is 25');
select ok(exists (select 1 from jsonb_array_elements(pg_temp.list('{"pageSize":100}') -> 'items') e where e ->> 'chapterId' is null), 'the sysadmin sees rows without a chapter');
select ok(tests.throws_code('u-s01', $$ select public.audit_list() $$, 'PT403', 'dbCore.errors.forbidden'), 'the chapter master councilor cannot read the audit trail');
select ok(tests.throws_code('u-national-officer', $$ select public.audit_list() $$, 'PT403', 'dbCore.errors.forbidden'), 'the national coordinator cannot read the audit trail');
select ok(tests.throws_code('u-par1', $$ select public.audit_list() $$, 'PT403'), 'a parent cannot read the audit trail');
select ok(tests.throws_code('u-s03', $$ select public.audit_list() $$, 'PT403'), 'a minor cannot read the audit trail');
select ok(tests.throws_code('u-s10', $$ select public.audit_list() $$, 'PT403'), 'a suspended user cannot read the audit trail');
select ok(tests.throws_code('x-expelled', $$ select public.audit_list() $$, 'PT403'), 'an expelled user cannot read the audit trail');
select ok(tests.throws_code('u-s11', $$ select public.audit_list() $$, 'PT403'), 'a pending user cannot read the audit trail');
select ok(tests.throws_code('anon', $$ select public.audit_list() $$, '42501'), 'anon cannot call audit_list');
select ok(tests.throws_code('anon', $$ select public.audit_for_entity('announcement', 'x') $$, '42501'), 'anon cannot call audit_for_entity');
select ok(tests.throws_code('anon', $$ select public.audit_export() $$, '42501'), 'anon cannot call audit_export');
select ok(tests.throws_code('u-admin', $$ select public.audit_list('[]'::jsonb) $$, 'PT422', 'comms.errors.invalidQuery'), 'a non-object query is rejected');

-- filters
select is((pg_temp.list('{"action":"post.created"}') ->> 'total')::int, (select count(*)::int from public.audit_log where action = 'post.created'), 'the exact action filter');
select is((pg_temp.list('{"action":"post."}') ->> 'total')::int, (select count(*)::int from public.audit_log where action like 'post.%'), 'the prefix action filter (ends in a dot)');
select cmp_ok((pg_temp.list('{"action":"post."}') ->> 'total')::int, '>', (pg_temp.list('{"action":"post.created"}') ->> 'total')::int, 'the prefix matches more than the exact code');
select is((pg_temp.list('{"entityType":"event"}') ->> 'total')::int, (select count(*)::int from public.audit_log where entity_type = 'event'), 'the entity type filter');
select is((pg_temp.list('{"entityType":"all"}') ->> 'total')::int, (select count(*)::int from public.audit_log), 'entityType all means no filter');
select is((pg_temp.list(format('{"actorId":"%s"}', tests.uid('u-s01'))) ->> 'total')::int, (select count(*)::int from public.audit_log where actor_id = tests.uid('u-s01')), 'the actor filter');
select is((pg_temp.list('{"chapterId":null}') ->> 'total')::int, (select count(*)::int from public.audit_log where chapter_id is null), 'chapterId null means national and system rows only');
select is((pg_temp.list('{"chapterId":"c0a00000-0000-4000-8000-000000000002"}') ->> 'total')::int, (select count(*)::int from public.audit_log where chapter_id = 'c0a00000-0000-4000-8000-000000000002'), 'a chapter id filters to that chapter');
select cmp_ok((pg_temp.list('{}') ->> 'total')::int, '>', (pg_temp.list('{"chapterId":null}') ->> 'total')::int, 'an absent chapterId key means all rows');
select is((pg_temp.list('{"from":"2026-05-10T00:00:00Z","to":"2026-05-12T23:59:59Z"}') ->> 'total')::int,
  (select count(*)::int from public.audit_log where at >= '2026-05-10T00:00:00Z' and at <= '2026-05-12T23:59:59Z'), 'the date range filter');
select is((pg_temp.list('{"search":"SPRING camp"}') ->> 'total')::int, 3, 'search is case-insensitive over the summary params');
select is((pg_temp.list('{"search":"postarchived"}') ->> 'total')::int, 1, 'search also matches the summary key');
select is((pg_temp.list('{"action":"post.","chapterId":"c0a00000-0000-4000-8000-000000000001","entityType":"announcement"}') ->> 'total')::int,
  (select count(*)::int from public.audit_log where action like 'post.%' and chapter_id = 'c0a00000-0000-4000-8000-000000000001' and entity_type = 'announcement'), 'filters combine');
select ok(tests.throws_code('u-admin', $$ select public.audit_list('{"actorId":"nope"}') $$, 'PT422', 'comms.errors.invalidQuery'), 'an invalid actor id is rejected');
select ok(tests.throws_code('u-admin', $$ select public.audit_list('{"from":"yesterday-ish"}') $$, 'PT422', 'comms.errors.invalidQuery'), 'an invalid date is rejected');

-- paging and order
select is(jsonb_array_length(pg_temp.list('{"page":2,"pageSize":10}') -> 'items'), 10, 'page 2 of size 10 holds 10 rows');
select is(jsonb_array_length(pg_temp.list('{"page":3,"pageSize":10}') -> 'items'), (select count(*)::int - 20 from public.audit_log), 'the last page holds the rest');
select is((pg_temp.list('{"pageSize":1000}') ->> 'pageSize')::int, 100, 'pageSize is capped at 100');
select is((select array_agg(e ->> 'id' order by ord) from jsonb_array_elements(pg_temp.list('{"pageSize":100}') -> 'items') with ordinality t (e, ord)),
  (select array_agg(l.seq::text order by l.at desc, l.seq desc) from public.audit_log l), 'rows are ordered by at then seq, newest first');

-- entity shape
select is(tests.keys(pg_temp.list('{"pageSize":1}') -> 'items' -> 0),
  array['action', 'actor', 'actorId', 'actorRole', 'at', 'chapterId', 'entityId', 'entityType', 'id', 'metadata', 'scope', 'summary'], 'an entry has exactly the AuditLogEntryView keys');
select is((select tests.keys(e -> 'actor') from jsonb_array_elements(pg_temp.list('{"pageSize":100}') -> 'items') e where e ->> 'actorId' is not null limit 1),
  array['avatarUrl', 'displayName', 'id'], 'the actor is a person_ref with no contact keys');
select is((select count(*)::int from jsonb_array_elements(pg_temp.list('{"pageSize":100}') -> 'items') e where e ->> 'actorId' is null and e -> 'actor' <> 'null'::jsonb), 0, 'a system entry has a null actor');

-- entity history
create temp table ents on commit drop as
select '60000000-0000-4000-8000-0000000a0001'::text as post, '60000000-0000-4000-8000-0000000e0001'::text as event;
select is(pg_temp.call('u-s01', format('select public.audit_for_entity(''announcement'', %L) as v', (select post from ents))), '[]'::jsonb, 'the owner of an announcement gets an empty history');
select is(pg_temp.call('x-ch2-chairman', format('select public.audit_for_entity(''announcement'', %L) as v', (select post from ents))), '[]'::jsonb, 'the ch-2 chairman gets an empty history');
select is(pg_temp.call('u-s03', format('select public.audit_for_entity(''announcement'', %L) as v', (select post from ents))), '[]'::jsonb, 'a minor gets an empty history');
select is(pg_temp.call('u-s10', format('select public.audit_for_entity(''announcement'', %L) as v', (select post from ents))), '[]'::jsonb, 'a suspended user gets an empty history');
select is(jsonb_array_length(pg_temp.call('u-admin', format('select public.audit_for_entity(''announcement'', %L) as v', (select post from ents)))), 3, 'the sysadmin sees all three rows of the announcement');
select is((select array_agg(distinct e ->> 'entityId') from jsonb_array_elements(pg_temp.call('u-admin', format('select public.audit_for_entity(''event'', %L) as v', (select event from ents)))) e), array[(select event from ents)], 'only that entity''s rows are returned');
select is(jsonb_array_length(pg_temp.call('u-admin', format('select public.audit_for_entity(''event'', %L) as v', (select event from ents)))), 4, 'the event history holds its four rows');
select is(pg_temp.call('u-admin', $$ select public.audit_for_entity('event', 'nope') as v $$), '[]'::jsonb, 'an unknown entity gives an empty history');

-- member history
select is(jsonb_array_length(pg_temp.call('u-admin', format('select public.audit_for_member(%L::uuid) as v', tests.uid('u-s01')))),
  (select count(*)::int from public.audit_log where actor_id = tests.uid('u-s01') or subject_user_id = tests.uid('u-s01')), 'the sysadmin sees the entries by or about u-s01');
select is((select e ->> 'action' from jsonb_array_elements(pg_temp.call('u-admin', format('select public.audit_for_member(%L::uuid) as v', tests.uid('u-s02')))) e), 'role.assigned', 'entries are found by subject_user_id too');
select is(pg_temp.call('u-s01', format('select public.audit_for_member(%L::uuid) as v', tests.uid('u-s01'))), '[]'::jsonb, 'a non-reader gets an empty member history');

-- export
select ok(tests.throws_code('u-national-officer', $$ select public.audit_export() $$, 'PT403', 'dbCore.errors.forbidden'), 'the national coordinator cannot export');
select ok(tests.throws_code('u-s01', $$ select public.audit_export() $$, 'PT403'), 'a chapter master councilor cannot export');
create temp table exp_before on commit drop as select count(*)::int as n from public.audit_log;
create temp table exp on commit drop as select pg_temp.call('u-admin', $$ select public.audit_export('{"action":"post."}') as v $$) as v;
select is(jsonb_array_length((select v from exp)), (select count(*)::int from public.audit_log where action like 'post.%'), 'the export applies the list filters');
select is((select count(*)::int from public.audit_log where action = 'audit.exported'), 1, 'one audit.exported row is written');
select is((select tests.keys(metadata) from public.audit_log where action = 'audit.exported'), array['filterKeys', 'rowCount'], 'export metadata holds the filter keys and the row count only');
select is((select metadata -> 'filterKeys' from public.audit_log where action = 'audit.exported'), '["action"]'::jsonb, 'the filter keys are recorded without their values');
select is((select summary ->> 'key' from public.audit_log where action = 'audit.exported'), 'comms.audit.auditExported', 'the summary key is comms.audit.auditExported');
select is((select count(*)::int from public.audit_log) - (select n from exp_before), 1, 'the export wrote exactly one row');
select is((select count(*)::int from public.audit_log l where l.action in ('notification.broadcast', 'audit.exported') and (l.summary::text || l.metadata::text) ~* '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|\+[0-9][0-9 ]{7,}[0-9]|DEM-[A-Z]{2}-[0-9]{3,}'), 0, 'no e-mail, phone or DeM ID in the audit rows of this item');

-- the export cap
select internal.audit_append('sync.completed', 'sync', 'bulk-' || g, null, null, 'messages.audit.syncCompleted', '{"count":1}', '{}', null, true) from generate_series(1, 5100) g;
select is(jsonb_array_length(pg_temp.call('u-admin', $$ select public.audit_export() as v $$)), 5000, 'the export is capped at 5000 rows');

-- integrity (regression only)
select throws_ok($$ update public.audit_log set entity_type = 'x' where seq = 1 $$, 'PT403', 'dbCore.errors.forbidden', 'an UPDATE of audit_log fails');
select throws_ok($$ delete from public.audit_log where seq = 1 $$, 'PT403', 'dbCore.errors.forbidden', 'a DELETE from audit_log fails');
select throws_ok($$ truncate public.audit_log $$, 'PT403', 'dbCore.errors.forbidden', 'a TRUNCATE of audit_log fails');
select is(internal.audit_verify(), null, 'audit_verify is clean');

select * from finish();
rollback;
