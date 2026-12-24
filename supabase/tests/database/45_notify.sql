-- Notifications: internal.notify_users (the single final body), notification_prefs, email_outbox and
-- default_notification_prefs. Owned here; comms-audit keeps only its caller-contract cases.
begin;
select plan(30);

-- default_notification_prefs
select is(
  (select array_agg(k order by k) from jsonb_object_keys(internal.default_notification_prefs() -> 'categories') k),
  array['account', 'announcements', 'approvals', 'chapter', 'chat', 'events', 'resources', 'system'], 'default prefs hold the eight categories');
select is(internal.default_notification_prefs() ->> 'digest', 'off', 'default digest is off');
select is((select bool_and((v ->> 'inApp')::boolean) from jsonb_each(internal.default_notification_prefs() -> 'categories') e (k, v)), true, 'every category is in-app by default');
select is(internal.valid_notification_categories('{"events": {"inApp": true}}'), false, 'a partial categories object is rejected by the check');

-- recipients: dedupe, null ids, actor, non-active
select is(internal.notify_users(array[tests.uid('u-member'), tests.uid('u-member')], 'events', 'dbCore.notifications.statusChanged', '{"status":"x"}'), 1, 'duplicate recipients get one notification');
select is((select count(*)::int from public.notifications where user_id = tests.uid('u-member')), 1, 'one row was inserted');
select ok(tests.notified(tests.uid('u-member'), 'dbCore.notifications.statusChanged'), 'tests.notified finds the notification by its key prefix');
select is((select title ->> 'key' from public.notifications where user_id = tests.uid('u-member')), 'dbCore.notifications.statusChanged.title', 'the title key is the prefix plus .title');
select is((select body ->> 'key' from public.notifications where user_id = tests.uid('u-member')), 'dbCore.notifications.statusChanged.body', 'the body key is the prefix plus .body');
select is(internal.notify_users(array[null, tests.uid('u-s08')]::uuid[], 'chapter', 'dbCore.notifications.statusChanged'), 1, 'null ids are skipped');
select is(internal.notify_users(array[tests.uid('u-s05')], 'chapter', 'dbCore.notifications.statusChanged', '{}', null, tests.uid('u-s05')), 0, 'the actor is not notified');
select is(internal.notify_users(array[tests.uid('u-s10'), tests.uid('u-s11'), tests.uid('x-expelled')], 'account', 'dbCore.notifications.statusChanged'), 0, 'suspended, pending and expelled recipients are skipped');
select is(internal.notify_users(array[gen_random_uuid()], 'account', 'dbCore.notifications.statusChanged'), 0, 'an unknown recipient never fails the caller');
select is(internal.notify_users(null::uuid[], 'account', 'dbCore.notifications.statusChanged'), 0, 'a null recipient list is an empty list');
select throws_ok($$ select internal.notify_users(array[tests.uid('u-member')], 'nope', 'dbCore.notifications.statusChanged') $$, 'PT422', 'dbCore.errors.invalidInput', 'an unknown category is rejected');

-- dedupe by key
select is(internal.notify_users(array[tests.uid('u-s03')], 'events', 'dbCore.notifications.statusChanged', '{}', null, null, 'dk-1'), 1, 'first call with a dedupe key inserts');
select is(internal.notify_users(array[tests.uid('u-s03')], 'events', 'dbCore.notifications.statusChanged', '{}', null, null, 'dk-1'), 0, 'second call with the same dedupe key inserts nothing');
select is((select count(*)::int from public.notifications where user_id = tests.uid('u-s03') and dedupe_key = 'dk-1'), 1, 'exactly one row per (user, dedupe key)');

-- preferences: inApp=false, email queue, digest mode
select tests.set_prefs('u-p01', '{"categories":{"events":{"inApp":false,"email":true}}}');
select is(internal.notify_users(array[tests.uid('u-p01')], 'events', 'dbCore.notifications.statusChanged'), 0, 'inApp=false inserts no notification and counts none');
select is((select count(*)::int from public.notifications where user_id = tests.uid('u-p01')), 0, 'no in-app row for inApp=false');
select is((select mode from public.email_outbox where user_id = tests.uid('u-p01')), 'immediate', 'email=true queues an immediate e-mail even when inApp=false');
select tests.set_prefs('u-p02', '{"digest":"daily","categories":{"chapter":{"inApp":true,"email":true}}}');
select is(internal.notify_users(array[tests.uid('u-p02')], 'chapter', 'dbCore.notifications.statusChanged'), 1, 'digest users still get the in-app row');
select is((select mode from public.email_outbox where user_id = tests.uid('u-p02')), 'digest', 'a digest user gets a digest-mode outbox row');
select is((select state from public.email_outbox where user_id = tests.uid('u-p02')), 'pending', 'outbox rows start pending');
select is(internal.notify_users(array[tests.uid('u-p03')], 'resources', 'dbCore.notifications.statusChanged'), 1, 'defaults apply without a prefs row');
select is((select count(*)::int from public.email_outbox where user_id = tests.uid('u-p03')), 0, 'resources e-mail is off by default');
select is(internal.notify_users(array[tests.uid('u-p01'), tests.uid('u-p02')], 'chapter', 'dbCore.notifications.statusChanged', '{}', null, null, 'dk-2'), 2, 'the return value counts in-app rows only');

-- who can read what
select is(has_table_privilege('authenticated', 'public.email_outbox', 'select'), false, 'authenticated cannot read the e-mail outbox');
select is(tests.rows_as('u-member', 'select count(*)::int as n from public.notifications where user_id <> tests.uid(''u-member'')') -> 0 ->> 'n', '0', 'a member sees only their own notifications');
select is(jsonb_array_length(tests.rows_as('u-p02', 'select user_id from public.notification_prefs')), 1, 'a member sees only their own preferences row');

select * from finish();
rollback;
