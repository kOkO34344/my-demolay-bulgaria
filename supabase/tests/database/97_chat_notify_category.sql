-- The notification category 'chat' (20260101970020): valid everywhere the other seven are, off for e-mail by default, and a
-- preferences row from before the category gets it without losing what the person chose.
begin;
select plan(20);

create function pg_temp.call(p text, q text) returns jsonb language sql as $$ select tests.rows_as(p, q) -> 0 -> 'v' $$;
create function pg_temp.cats(p_without text default null) returns jsonb language sql as $$
  select jsonb_object_agg(k, jsonb_build_object('inApp', true, 'email', false))
    from unnest(array['announcements', 'events', 'resources', 'chapter', 'approvals', 'account', 'system', 'chat']) k
   where k is distinct from p_without
$$;

-- defaults and the check
select is(internal.default_notification_prefs() -> 'categories' -> 'chat', '{"inApp": true, "email": false}'::jsonb, 'chat is in-app on and e-mail off by default');
select is(internal.valid_notification_categories(pg_temp.cats()), true, 'the eight categories are valid');
select is(internal.valid_notification_categories(pg_temp.cats('chat')), false, 'seven categories without chat are not valid any more');
select is(internal.valid_notification_categories(pg_temp.cats() || '{"other": {"inApp": true, "email": true}}'), false, 'a ninth category is refused');
select is((select count(*)::int from public.notification_prefs where not (categories ? 'chat')), 0, 'no stored preferences row lacks chat');

-- the repair of an old row: the statement of the migration, on a row written before the category existed
alter table public.notification_prefs drop constraint notification_prefs_categories_check;
insert into public.notification_prefs (user_id, categories, digest)
values (tests.uid('u-p03'), pg_temp.cats('chat') || '{"events": {"inApp": false, "email": true}}', 'weekly')
on conflict (user_id) do update set categories = excluded.categories, digest = excluded.digest;
update public.notification_prefs
   set categories = categories
       || pg_catalog.jsonb_build_object('chat', (internal.default_notification_prefs()) -> 'categories' -> 'chat')
 where not pg_catalog.jsonb_exists(categories, 'chat');
alter table public.notification_prefs add constraint notification_prefs_categories_check
  check (internal.valid_notification_categories(categories));
select is((select categories -> 'chat' from public.notification_prefs where user_id = tests.uid('u-p03')), '{"inApp": true, "email": false}'::jsonb, 'an old row gets chat with its default');
select is((select categories -> 'events' from public.notification_prefs where user_id = tests.uid('u-p03')), '{"inApp": false, "email": true}'::jsonb, 'the repair keeps what the person chose');
select is((select digest from public.notification_prefs where user_id = tests.uid('u-p03')), 'weekly', 'the repair keeps the digest');

-- notify_users
select is(internal.notify_users(array[tests.uid('u-p01')], 'chat', 'chatDb.notifications.newMessage'), 1, 'a chat notification is sent');
select is((select category from public.notifications where user_id = tests.uid('u-p01') and title ->> 'key' = 'chatDb.notifications.newMessage.title'), 'chat', 'the row carries the category');
select is((select count(*)::int from public.email_outbox where user_id = tests.uid('u-p01') and category = 'chat'), 0, 'chat queues no e-mail by default');
select tests.set_prefs('u-p02', '{"categories":{"chat":{"inApp":false,"email":true}}}');
select is(internal.notify_users(array[tests.uid('u-p02')], 'chat', 'chatDb.notifications.newMessage'), 0, 'chat in-app switched off inserts no notification');
select is((select count(*)::int from public.email_outbox where user_id = tests.uid('u-p02') and category = 'chat'), 1, 'the outbox accepts the category');
select throws_ok($$ select internal.notify_users(array[tests.uid('u-p01')], 'nope', 'chatDb.notifications.newMessage') $$, 'PT422', 'dbCore.errors.invalidInput', 'an unknown category is still rejected');

-- the person's own list and settings
select is(jsonb_array_length(pg_temp.call('u-p01', $$ select public.notification_list('all', 'chat') as v $$)), 1, 'the list filters by chat');
select ok(tests.throws_code('u-p01', $$ select public.notification_list('all', 'nope') $$, 'PT422', 'comms.errors.invalidQuery'), 'the list still refuses an unknown category');
select is(
  pg_temp.call('u-p01', format('select public.notification_preferences_update(%L::jsonb) as v', jsonb_build_object('categories', pg_temp.cats() || '{"chat": {"inApp": false, "email": false}}', 'digest', 'off'))) -> 'categories' -> 'chat',
  '{"inApp": false, "email": false}'::jsonb, 'a person switches chat off');
select is(pg_temp.call('u-p01', 'select public.notification_preferences_get() as v') -> 'categories' -> 'chat' ->> 'inApp', 'false', 'the choice is stored');
select ok(tests.throws_code('u-p01', format('select public.notification_preferences_update(%L::jsonb)', jsonb_build_object('categories', pg_temp.cats('chat'), 'digest', 'off')), 'PT422', 'comms.errors.invalidPreferences'), 'preferences without chat are refused with the field error');

-- the seven older categories behave as before
select is(
  (select count(*)::int from unnest(array['announcements', 'events', 'resources', 'chapter', 'approvals', 'account', 'system']) k
    where internal.notify_users(array[tests.uid('u-s08')], k, 'dbCore.notifications.statusChanged') = 1), 7, 'the seven older categories still notify');

select * from finish();
rollback;
