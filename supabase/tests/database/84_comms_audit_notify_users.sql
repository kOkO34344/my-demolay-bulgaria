-- Caller contract of the foundation internal.notify_users as the broadcast uses it (the function itself
-- is tested in 45_notify.sql): broadcast_id, the returned count, the key prefix and the params.
begin;
select plan(9);

create temp table res on commit drop as
select tests.rows_as('u-s01', $$ select public.notification_broadcast('84000000-0000-4000-8000-0000000000a1', '{"scope":"chapter","chapterId":"c0a00000-0000-4000-8000-000000000001"}',
  'chapter', '{"en":"Meeting","bg":"Среща"}', '{"en":"Tonight","bg":"Тази вечер"}', '{"to":"/events","entityType":"event","entityId":"e-2"}') as v $$) -> 0 -> 'v' as v;
create temp table bid on commit drop as
select id from public.notification_broadcasts where request_id = '84000000-0000-4000-8000-0000000000a1';

select is((select count(*)::int from public.notifications n where n.broadcast_id = (select id from bid)), ((select v ->> 'recipientCount' from res))::int, 'recipientCount equals the rows notify_users wrote for the broadcast id');
select ok(tests.notified(tests.uid('u-s03'), 'comms.notifications.broadcast'), 'tests.notified sees the broadcast for a chapter member');
select ok(not exists (select 1 from public.notifications n where n.broadcast_id = (select id from bid) and n.user_id = tests.uid('u-s01')), 'the sender gets no notification');
select is((select title ->> 'key' from public.notifications n where n.broadcast_id = (select id from bid) limit 1), 'comms.notifications.broadcast.title', 'the title key is the prefix plus .title');
select is((select body ->> 'key' from public.notifications n where n.broadcast_id = (select id from bid) limit 1), 'comms.notifications.broadcast.body', 'the body key is the prefix plus .body');
select is((select tests.keys(title -> 'params') from public.notifications n where n.broadcast_id = (select id from bid) limit 1), array['body', 'title'], 'the params carry the bilingual title and body');
select is((select title -> 'params' -> 'title' from public.notifications n where n.broadcast_id = (select id from bid) limit 1), '{"en":"Meeting","bg":"Среща"}'::jsonb, 'the title param is the {en, bg} object');
select is((select link from public.notifications n where n.broadcast_id = (select id from bid) limit 1), '{"to":"/events","entityType":"event","entityId":"e-2"}'::jsonb, 'the link is stored as sent');
select is((select count(distinct n.category)::int from public.notifications n where n.broadcast_id = (select id from bid)), 1, 'every broadcast notification has the broadcast category');

select * from finish();
rollback;
