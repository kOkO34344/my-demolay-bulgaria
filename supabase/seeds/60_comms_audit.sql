-- Fixtures of comms-audit (M3.4): preferences, notifications, two broadcasts and about 20 audit entries.
-- Fictional personas only (see the persona catalogue). audit_log is never hand-written: every entry goes
-- through internal.audit_append so the hash chain stays valid. A session-level test clock gives the
-- entries distinct, fixed times; it is reset at the end.
set dm.seeding = 'on';

-- ---- preferences (only through tests.set_prefs) ------------------------------------------------
select tests.set_prefs('u-s05', '{"categories":{"announcements":{"inApp":false,"email":true}}}');
select tests.set_prefs('u-s08', '{"categories":{"announcements":{"email":false}}}');
select tests.set_prefs('x-adult-member', '{"digest":"off"}');
select tests.set_prefs('u-s09', '{"digest":"daily"}');
-- u-p01 (ch-2) has no preferences row on purpose: the defaults apply.

-- ---- notifications addressed directly (no broadcast) -------------------------------------------
do $$
declare
  v_cats text[] := array['announcements', 'events', 'resources', 'chapter', 'approvals', 'account', 'system'];
  r record;
  i int;
begin
  for r in select * from (values
      ('u-s03', 1, 12, 4), ('u-s01', 2, 11, 5), ('u-par1', 3, 3, 1), ('u-national-officer', 4, 3, 1), ('u-admin', 5, 3, 2)
    ) v (persona, n, total, unread)
  loop
    for i in 1 .. r.total loop
      insert into public.notifications (id, user_id, category, title, body, link, actor_id, created_at, read_at)
      values (
        ('60000000-0000-4000-8000-' || lpad(r.n::text, 4, '0') || lpad(i::text, 8, '0'))::uuid,
        tests.uid(r.persona), v_cats[1 + (i - 1) % 7],
        jsonb_build_object('kind', 'key', 'key', 'dbCore.notifications.statusChanged.title', 'params', jsonb_build_object('status', 'active')),
        jsonb_build_object('kind', 'key', 'key', 'dbCore.notifications.statusChanged.body', 'params', jsonb_build_object('status', 'active')),
        case when i = 1 then null
             else jsonb_build_object('to', '/news/a-' || i, 'entityType', 'announcement', 'entityId', 'a-' || i) end,
        case when i % 3 = 0 then tests.uid('u-s01') else null end,
        timestamptz '2026-05-10 08:00:00+00' + make_interval(hours => i),
        case when i <= r.total - r.unread then timestamptz '2026-05-12 08:00:00+00' + make_interval(hours => i) else null end);
    end loop;
  end loop;
end $$;

-- ---- two broadcasts, written the way notification_broadcast writes them --------------------------
do $$
declare
  v_ch1 uuid := 'c0a00000-0000-4000-8000-000000000001';
  v_sender uuid;
  v_audience uuid[];
  v_inapp int;
  v_email int;
  v_id uuid;
  v_title jsonb;
  v_body jsonb;
  v_n int;
  -- Only the personas this item's tests read get the broadcast notification rows; everybody else keeps
  -- an empty notification list, because the foundation tests (45_notify) assume that.
  v_seeded uuid[] := array[tests.uid('u-s03'), tests.uid('u-s01'), tests.uid('u-par1'), tests.uid('u-admin')];
begin
  -- chapter broadcast by u-s01 to ch-1
  perform set_config('dm.test_now', '2026-05-20T09:00:00Z', false);
  v_sender := tests.uid('u-s01');
  v_id := '60000000-0000-4000-8000-00000000b001';
  v_title := internal.loc('Chapter meeting moved', 'Срещата на обителта е преместена');
  v_body := internal.loc('This month the meeting starts at 19:00.', 'Този месец срещата започва в 19:00 ч.');
  v_audience := internal.broadcast_audience('chapter', v_ch1, v_sender);
  v_inapp := internal.pref_enabled_count(v_audience, 'chapter', 'inApp');
  v_email := internal.pref_enabled_count(v_audience, 'chapter', 'email');
  insert into public.notification_broadcasts (id, request_id, sent_by, scope, chapter_id, category, title, body, link, recipient_count, email_count)
  values (v_id, '60000000-0000-4000-8000-00000000c001', v_sender, 'chapter', v_ch1, 'chapter', v_title, v_body,
          '{"to":"/events","entityType":"event","entityId":"e-1"}', v_inapp, v_email);
  perform internal.audit_append('notification.broadcast', 'notification', v_id::text, v_ch1, null,
    case when v_inapp = 1 then 'messages.audit.broadcast_one' else 'messages.audit.broadcast_other' end,
    jsonb_build_object('title', v_title, 'count', v_inapp),
    jsonb_build_object('broadcastId', v_id, 'scope', 'chapter', 'category', 'chapter', 'recipientCount', v_inapp, 'emailCount', v_email),
    v_sender, false, '60000000-0000-4000-8000-00000000c001');
  v_n := internal.notify_users(array(select a from unnest(v_audience) a where a = any (v_seeded)), 'chapter', 'comms.notifications.broadcast',
    jsonb_build_object('title', v_title, 'body', v_body), '{"to":"/events","entityType":"event","entityId":"e-1"}', null, null, v_id);

  -- national broadcast by u-national-officer
  perform set_config('dm.test_now', '2026-05-21T09:00:00Z', false);
  v_sender := tests.uid('u-national-officer');
  v_id := '60000000-0000-4000-8000-00000000b002';
  v_title := internal.loc('National gathering', 'Национален сбор');
  v_body := internal.loc('Registration for the national gathering is open.', 'Записването за националния сбор е отворено.');
  v_audience := internal.broadcast_audience('national', null, v_sender);
  v_inapp := internal.pref_enabled_count(v_audience, 'announcements', 'inApp');
  v_email := internal.pref_enabled_count(v_audience, 'announcements', 'email');
  insert into public.notification_broadcasts (id, request_id, sent_by, scope, chapter_id, category, title, body, link, recipient_count, email_count)
  values (v_id, '60000000-0000-4000-8000-00000000c002', v_sender, 'national', null, 'announcements', v_title, v_body, null, v_inapp, v_email);
  perform internal.audit_append('notification.broadcast', 'notification', v_id::text, null, null,
    case when v_inapp = 1 then 'messages.audit.broadcast_one' else 'messages.audit.broadcast_other' end,
    jsonb_build_object('title', v_title, 'count', v_inapp),
    jsonb_build_object('broadcastId', v_id, 'scope', 'national', 'category', 'announcements', 'recipientCount', v_inapp, 'emailCount', v_email),
    v_sender, false, '60000000-0000-4000-8000-00000000c002');
  v_n := internal.notify_users(array(select a from unnest(v_audience) a where a = any (v_seeded)), 'announcements', 'comms.notifications.broadcast',
    jsonb_build_object('title', v_title, 'body', v_body), null, null, null, v_id);
end $$;

-- ---- audit entries through internal.audit_append -----------------------------------------------
do $$
declare
  c1 uuid := 'c0a00000-0000-4000-8000-000000000001';
  c2 uuid := 'c0a00000-0000-4000-8000-000000000002';
  c3 uuid := 'c0a00000-0000-4000-8000-000000000003';
  v_post text := '60000000-0000-4000-8000-0000000a0001';
  v_event text := '60000000-0000-4000-8000-0000000e0001';
  v_res text := '60000000-0000-4000-8000-0000000b0001';
  r record;
begin
  for r in select * from (values
    -- day, actor ('' = system), action, entity type, entity id, chapter, subject, summary key, params
    (1,  'u-s01', 'post.created',        'announcement', v_post, c1, null, 'messages.audit.postCreated',     '{"title":"Spring camp"}'),
    (2,  'u-s01', 'post.submitted',      'announcement', v_post, c1, null, 'messages.audit.postSubmitted',   '{"title":"Spring camp"}'),
    (3,  'u-s01', 'post.published',      'announcement', v_post, c1, null, 'messages.audit.postPublished',   '{"title":"Spring camp"}'),
    (4,  'u-s01', 'event.created',       'event',        v_event, c1, null, 'messages.audit.eventCreated',   '{"title":"Open evening"}'),
    (5,  'u-s01', 'event.updated',       'event',        v_event, c1, null, 'messages.audit.eventUpdated',   '{"title":"Open evening"}'),
    (6,  'u-s01', 'event.published',     'event',        v_event, c1, null, 'messages.audit.eventPublished', '{"title":"Open evening"}'),
    (7,  'u-s01', 'resource.created',    'resource',     v_res,  c1, null, 'messages.audit.resourceCreated', '{"title":"Ritual guide"}'),
    (8,  'u-s01', 'resource.updated',    'resource',     v_res,  c1, null, 'messages.audit.resourceUpdated', '{"title":"Ritual guide"}'),
    (9,  'u-admin', 'role.assigned',     'role_assignment', tests.uid('u-s02')::text, c1, tests.uid('u-s02'), 'messages.audit.roleAssigned', '{"role":"ch_sc"}'),
    (10, 'u-officer', 'account.rejected', 'member',      tests.uid('u-s11')::text, c1, tests.uid('u-s11'), 'messages.audit.accountRejected', '{}'),
    (11, 'u-p01', 'post.created',        'announcement', 'ann-ch2-1', c2, null, 'messages.audit.postCreated', '{"title":"Plovdiv news"}'),
    (12, 'u-p01', 'event.created',       'event',        'evt-ch2-1', c2, null, 'messages.audit.eventCreated', '{"title":"Plovdiv meeting"}'),
    (13, 'x-ch2-chairman', 'post.published', 'announcement', 'ann-ch2-1', c2, null, 'messages.audit.postPublished', '{"title":"Plovdiv news"}'),
    (14, 'u-national-officer', 'post.created', 'announcement', 'ann-nat-1', null, null, 'messages.audit.postCreated', '{"title":"National notice"}'),
    (15, 'u-national-officer', 'event.created', 'event',   'evt-nat-1', null, null, 'messages.audit.eventCreated', '{"title":"National gathering"}'),
    (16, 'u-admin', 'special_assignment.created', 'special_assignment', tests.uid('u-s06')::text, c3, tests.uid('u-s06'), 'messages.audit.specialAssignmentCreated', '{"permission":"event.create"}'),
    (17, '',        'sync.completed',    'sync',         'sync-1', null, null, 'messages.audit.syncCompleted', '{"count":12}'),
    (18, 'u-admin', 'member.status_changed', 'member',   tests.uid('u-s10')::text, c1, tests.uid('u-s10'), 'messages.audit.memberStatusChanged', '{"status":"suspended"}'),
    (19, 'x-multi', 'resource.created',  'resource',     'res-ch2-1', c2, null, 'messages.audit.resourceCreated', '{"title":"Treasury template"}'),
    (20, 'x-multi', 'event.updated',     'event',        v_event, c1, null, 'messages.audit.eventUpdated', '{"title":"Open evening"}'),
    (21, '',        'post.archived',     'announcement', 'ann-old-1', c1, null, 'messages.audit.postArchived', '{"title":"Old notice"}')
  ) v (day, actor, action, etype, eid, chapter, subject, skey, params)
  loop
    perform set_config('dm.test_now', (timestamptz '2026-05-01 10:00:00+00' + make_interval(days => r.day))::text, false);
    perform internal.audit_append(r.action, r.etype, r.eid, r.chapter, r.subject, r.skey, r.params::jsonb, '{}'::jsonb,
      case when r.actor = '' then null else tests.uid(r.actor) end, r.actor = '', null);
  end loop;
end $$;

select set_config('dm.test_now', '', false);

-- ---- audited-RPC registry (read by 72_meta_audit) ----------------------------------------------
insert into tests.audited_rpcs (rpc, action, persona, args) values
  ('notification_broadcast', 'notification.broadcast', 'u-s01',
   '{"p_request_id":"60000000-0000-4000-8000-00000000d001","p_audience":{"scope":"chapter","chapterId":"c0a00000-0000-4000-8000-000000000001"},"p_category":"chapter","p_title":{"en":"Registry meta-test","bg":"Мета тест на регистъра"},"p_body":{"en":"Registry meta-test body","bg":"Тяло на мета теста"},"p_link":null}'),
  ('audit_export', 'audit.exported', 'u-admin', '{"p_query":{"action":"post."}}');

-- No new object needs a tests.lint_allow row: notification_broadcasts has no table grant for authenticated
-- and no direct write path, and its policy helpers are already registered by the foundation.

reset dm.seeding;
