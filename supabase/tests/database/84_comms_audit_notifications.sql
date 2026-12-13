-- Own notifications: row-level visibility, locked accounts, list filters, mark-read idempotence and
-- existence masking. Personas act only through tests.rows_as / tests.throws_code.
begin;
select plan(44);

create function pg_temp.call(p text, q text) returns jsonb language sql as $$ select tests.rows_as(p, q) -> 0 -> 'v' $$;

-- a notification row for each locked persona: the active gate must hide it
insert into public.notifications (user_id, category, title, body)
select tests.uid(p), 'account', '{"kind":"key","key":"dbCore.notifications.statusChanged.title","params":{}}', '{"kind":"key","key":"dbCore.notifications.statusChanged.body","params":{}}'
  from unnest(array['u-s10', 'x-expelled', 'u-s11']) p;

-- visibility through the table
select is(pg_temp.call('u-s03', 'select count(*)::int as v from public.notifications'), '14'::jsonb, 'u-s03 sees its 14 own notifications');
select is(pg_temp.call('u-s03', 'select count(*)::int as v from public.notifications where user_id <> tests.uid(''u-s03'')'), '0'::jsonb, 'u-s03 sees nobody else''s notifications');
select is(pg_temp.call('u-admin', 'select count(*)::int as v from public.notifications where user_id <> tests.uid(''u-admin'')'), '0'::jsonb, 'the sysadmin sees only own notifications');
select cmp_ok((pg_temp.call('u-admin', 'select count(*)::int as v from public.notifications'))::int, '>', 0, 'the sysadmin sees own rows');
select is(pg_temp.call('u-national-officer', 'select count(*)::int as v from public.notifications where user_id <> tests.uid(''u-national-officer'')'), '0'::jsonb, 'the national coordinator sees only own notifications');
select is(pg_temp.call('u-s01', 'select count(*)::int as v from public.notifications'), '12'::jsonb, 'u-s01 sees its 12 own notifications');
select is(pg_temp.call('u-s10', 'select count(*)::int as v from public.notifications'), '0'::jsonb, 'a suspended user reads nothing');
select is(pg_temp.call('x-expelled', 'select count(*)::int as v from public.notifications'), '0'::jsonb, 'an expelled user reads nothing');
select is(pg_temp.call('u-s11', 'select count(*)::int as v from public.notifications'), '0'::jsonb, 'a pending user reads nothing');
select ok(tests.throws_code('anon', 'select count(*) from public.notifications', '42501'), 'anon has no privilege on notifications');
select ok(tests.throws_code('anon', 'select public.notification_list()', '42501'), 'anon cannot call notification_list');
select ok(tests.throws_code('u-s03', $$ insert into public.notifications (user_id, category, title, body) values (tests.uid('u-s03'), 'system', '{}', '{}') $$, '42501'), 'u-s03 cannot insert notifications');
select ok(tests.throws_code('u-s03', $$ update public.notifications set read_at = null where user_id = tests.uid('u-s03') $$, '42501'), 'u-s03 cannot update notifications directly');
select ok(tests.throws_code('u-s03', $$ delete from public.notifications where user_id = tests.uid('u-s03') $$, '42501'), 'u-s03 cannot delete notifications');

-- list: shape, ordering, filters
select is(jsonb_array_length(pg_temp.call('u-s03', 'select public.notification_list() as v')), 14, 'the default list holds all 14 rows');
select is(tests.keys(pg_temp.call('u-s03', 'select public.notification_list() as v') -> 0),
  array['actorId', 'body', 'category', 'createdAt', 'id', 'link', 'readAt', 'title', 'userId'], 'a notification has exactly the Notification keys');
select is(tests.keys(pg_temp.call('u-s03', 'select public.notification_list() as v') -> 0 -> 'title'), array['key', 'kind', 'params'], 'title is a LocalizedMessage key');
select is((select array_agg(e ->> 'id' order by ord) from jsonb_array_elements(pg_temp.call('u-s03', 'select public.notification_list() as v')) with ordinality t (e, ord)),
  (select array_agg(n.id::text order by n.created_at desc, n.id desc) from public.notifications n where n.user_id = tests.uid('u-s03')), 'the list is ordered by created_at then id, newest first');
select is(jsonb_array_length(pg_temp.call('u-s03', $$ select public.notification_list('unread') as v $$)), 6, 'the unread filter returns the 6 unread rows');
select is(jsonb_array_length(pg_temp.call('u-s03', $$ select public.notification_list('all', 'events') as v $$)),
  (select count(*)::int from public.notifications where user_id = tests.uid('u-s03') and category = 'events'), 'the category filter returns the events rows');
select is(jsonb_array_length(pg_temp.call('u-s03', $$ select public.notification_list('all', 'all', 3) as v $$)), 3, 'the limit applies');
select is(jsonb_array_length(pg_temp.call('u-s03', $$ select public.notification_list('all', 'all', 0) as v $$)), 1, 'a limit below 1 is raised to 1');
select is(exists (select 1 from jsonb_array_elements(pg_temp.call('u-s03', 'select public.notification_list() as v')) e where e -> 'link' = 'null'::jsonb), true, 'a notification can have a null link');
select is((select tests.keys(e -> 'link') from jsonb_array_elements(pg_temp.call('u-s03', 'select public.notification_list() as v')) e where e -> 'link' <> 'null'::jsonb limit 1),
  array['entityId', 'entityType', 'to'], 'a link has {to, entityType, entityId}');
select ok(tests.throws_code('u-s03', $$ select public.notification_list('bogus') $$, 'PT422', 'comms.errors.invalidQuery'), 'an unknown filter is rejected');
select ok(tests.throws_code('u-s03', $$ select public.notification_list('all', 'bogus') $$, 'PT422', 'comms.errors.invalidQuery'), 'an unknown category is rejected');
select is(pg_temp.call('u-s10', 'select public.notification_list() as v'), '[]'::jsonb, 'a suspended caller gets an empty list');
select is(pg_temp.call('u-s11', 'select public.notification_list() as v'), '[]'::jsonb, 'a pending caller gets an empty list');

-- the limit cap of 200
insert into public.notifications (user_id, category, title, body)
select tests.uid('u-s08'), 'system', '{"kind":"key","key":"dbCore.notifications.statusChanged.title","params":{}}', '{"kind":"key","key":"dbCore.notifications.statusChanged.body","params":{}}'
  from generate_series(1, 205);
select is(jsonb_array_length(pg_temp.call('u-s08', $$ select public.notification_list('all', 'all', 5000) as v $$)), 200, 'the list limit is capped at 200');

-- unread count and mark read
select is(pg_temp.call('u-s03', 'select public.notification_unread_count() as v'), '6'::jsonb, 'u-s03 has 6 unread');
select is(pg_temp.call('u-s10', 'select public.notification_unread_count() as v'), '0'::jsonb, 'a suspended caller counts 0 unread');
select tests.set_now('2026-07-01T10:00:00Z');
create temp table pick on commit drop as
  select (select id from public.notifications where user_id = tests.uid('u-s03') and read_at is null order by id limit 1) as mine,
         (select id from public.notifications where user_id = tests.uid('u-s01') and read_at is null order by id limit 1) as theirs;
select is(pg_temp.call('u-s03', format('select 1 as v from (select public.notification_mark_read(%L::uuid)) x', (select mine from pick))), '1'::jsonb, 'u-s03 marks its own unread row');
select is((select read_at from public.notifications where id = (select mine from pick)), '2026-07-01T10:00:00Z'::timestamptz, 'read_at is set from the clock');
select tests.set_now('2026-07-02T10:00:00Z');
select pg_temp.call('u-s03', format('select 1 as v from (select public.notification_mark_read(%L::uuid)) x', (select mine from pick)));
select is((select read_at from public.notifications where id = (select mine from pick)), '2026-07-01T10:00:00Z'::timestamptz, 'marking again keeps the first timestamp');
select is(pg_temp.call('u-s03', 'select public.notification_unread_count() as v'), '5'::jsonb, 'the unread count falls from 6 to 5');
select ok(tests.throws_code('u-s03', format('select public.notification_mark_read(%L::uuid)', (select theirs from pick)), 'PT404', 'dbCore.errors.notFound'), 'marking another member''s row raises PT404');
select is((select read_at from public.notifications where id = (select theirs from pick)), null, 'the other member''s row is unchanged');
select ok(tests.throws_code('u-s03', $$ select public.notification_mark_read(gen_random_uuid()) $$, 'PT404', 'dbCore.errors.notFound'), 'an unknown id raises the same PT404');
select ok(tests.throws_code('u-s10', format('select public.notification_mark_read(%L::uuid)', (select mine from pick)), 'PT403', 'dbCore.errors.forbidden'), 'a suspended user cannot mark read (account_inactive)');
select ok(tests.throws_code('u-s10', 'select public.notification_mark_all_read()', 'PT403', 'dbCore.errors.forbidden'), 'a suspended user cannot mark all read');
select is(pg_temp.call('u-s03', 'select public.notification_mark_all_read() as v'), '5'::jsonb, 'mark_all_read returns the number of rows it marked');
select is(pg_temp.call('u-s03', 'select public.notification_mark_all_read() as v'), '0'::jsonb, 'a second mark_all_read returns 0');
select is(pg_temp.call('u-s03', 'select public.notification_unread_count() as v'), '0'::jsonb, 'nothing is unread afterwards');
select is((select count(*)::int from public.notifications where user_id = tests.uid('u-s01') and read_at is null), 6, 'u-s01''s unread rows are untouched');

select * from finish();
rollback;
