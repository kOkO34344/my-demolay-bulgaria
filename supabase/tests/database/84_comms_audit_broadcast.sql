-- notification_broadcast: authorization matrix, validation, rate limit, idempotency, audience, counts,
-- the audit row and atomicity.
begin;
select plan(66);

create function pg_temp.call(p text, q text) returns jsonb language sql as $$ select tests.rows_as(p, q) -> 0 -> 'v' $$;
create function pg_temp.ch(n int) returns text language sql as $$
  select format('{"scope":"chapter","chapterId":"c0a00000-0000-4000-8000-%s"}', lpad(n::text, 12, '0')) $$;
create function pg_temp.bc(req text, aud text, cat text default 'announcements', title text default '{"en":"Hello","bg":"Здравей"}',
                           body text default '{"en":"Body","bg":"Текст"}', lnk text default 'null') returns text language sql as $$
  select format('select public.notification_broadcast(%L::uuid, %L::jsonb, %L, %L::jsonb, %L::jsonb, %L::jsonb) as v', req, aud, cat, title, body, lnk) $$;
create function pg_temp.rid(n int) returns text language sql as $$ select format('84000000-0000-4000-8000-%s', lpad(n::text, 12, '0')) $$;
create function pg_temp.hint_of(p text, q text) returns text language plpgsql as $$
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

-- authorization
select is(tests.keys(pg_temp.call('u-s01', pg_temp.bc(pg_temp.rid(1), pg_temp.ch(1)))), array['emailCount', 'recipientCount'], 'the result has exactly {recipientCount, emailCount}');
select ok(tests.throws_code('u-s01', pg_temp.bc(pg_temp.rid(2), pg_temp.ch(2)), 'PT403', 'dbCore.errors.forbidden'), 'a chapter master councilor cannot broadcast to another chapter');
select ok(tests.throws_code('u-s01', pg_temp.bc(pg_temp.rid(3), '{"scope":"national"}'), 'PT403', 'dbCore.errors.forbidden'), 'a chapter master councilor cannot broadcast nationally');
select ok(tests.throws_code('x-ch2-chairman', pg_temp.bc(pg_temp.rid(4), pg_temp.ch(1)), 'PT403', 'dbCore.errors.forbidden'), 'the ch-2 chairman cannot broadcast to ch-1');
select ok(not tests.throws_code('x-ch2-chairman', pg_temp.bc(pg_temp.rid(5), pg_temp.ch(2)), 'PT403'), 'the ch-2 chairman can broadcast to ch-2');
select ok(not tests.throws_code('u-national-officer', pg_temp.bc(pg_temp.rid(6), pg_temp.ch(3)), 'PT403'), 'the national coordinator can broadcast to a chapter');
select ok(not tests.throws_code('u-national-officer', pg_temp.bc(pg_temp.rid(7), '{"scope":"national"}'), 'PT403'), 'the national coordinator can broadcast nationally');
select ok(not tests.throws_code('u-admin', pg_temp.bc(pg_temp.rid(8), pg_temp.ch(1)), 'PT403'), 'the sysadmin can broadcast to a chapter');
select ok(not tests.throws_code('u-admin', pg_temp.bc(pg_temp.rid(9), '{"scope":"national"}'), 'PT403'), 'the sysadmin can broadcast nationally');
select ok(tests.throws_code('u-s03', pg_temp.bc(pg_temp.rid(10), pg_temp.ch(1)), 'PT403', 'dbCore.errors.forbidden'), 'a minor member cannot broadcast');
select ok(tests.throws_code('u-par1', pg_temp.bc(pg_temp.rid(11), pg_temp.ch(1)), 'PT403', 'dbCore.errors.forbidden'), 'a parent cannot broadcast');
select ok(tests.throws_code('u-treasurer', pg_temp.bc(pg_temp.rid(12), pg_temp.ch(1)), 'PT403', 'dbCore.errors.forbidden'), 'the treasurer cannot broadcast');
select ok(tests.throws_code('u-s10', pg_temp.bc(pg_temp.rid(13), pg_temp.ch(1)), 'PT403', 'dbCore.errors.forbidden'), 'a suspended user cannot broadcast');
select is(pg_temp.hint_of('u-s10', pg_temp.bc(pg_temp.rid(13), pg_temp.ch(1))), 'account_inactive', 'a suspended user is refused as account_inactive');
select is(pg_temp.hint_of('x-expelled', pg_temp.bc(pg_temp.rid(14), pg_temp.ch(1))), 'account_inactive', 'an expelled user is refused as account_inactive');
select is(pg_temp.hint_of('u-s11', pg_temp.bc(pg_temp.rid(15), pg_temp.ch(1))), 'account_inactive', 'a pending user is refused as account_inactive');
select is(pg_temp.hint_of('u-s03', pg_temp.bc(pg_temp.rid(10), pg_temp.ch(1))), 'permission_denied', 'an ordinary member is refused as permission_denied');
select ok(tests.throws_code('anon', pg_temp.bc(pg_temp.rid(16), pg_temp.ch(1)), '42501'), 'anon is denied');

-- validation
select ok(tests.throws_code('u-s01', pg_temp.bc(pg_temp.rid(20), pg_temp.ch(1), 'account'), 'PT422', 'comms.errors.invalidCategory'), 'category account is rejected');
select ok(tests.throws_code('u-s01', pg_temp.bc(pg_temp.rid(21), pg_temp.ch(1), 'approvals'), 'PT422', 'comms.errors.invalidCategory'), 'category approvals is rejected');
select ok(tests.throws_code('u-s01', pg_temp.bc(pg_temp.rid(22), pg_temp.ch(1), 'system'), 'PT422', 'comms.errors.invalidCategory'), 'category system is rejected');
select ok(not tests.throws_code('u-s01', pg_temp.bc(pg_temp.rid(23), pg_temp.ch(1), 'events'), 'PT422'), 'category events is accepted');
select ok(tests.throws_code('u-s01', pg_temp.bc(pg_temp.rid(24), pg_temp.ch(1), 'announcements', '{"en":"Only English"}'), 'PT422', 'comms.errors.localizedRequired'), 'a title without bg is rejected');
select ok(tests.throws_code('u-s01', pg_temp.bc(pg_temp.rid(25), pg_temp.ch(1), 'announcements', '{"en":"A","bg":"  "}'), 'PT422', 'comms.errors.localizedRequired'), 'a blank bg title is rejected');
select ok(tests.throws_code('u-s01', pg_temp.bc(pg_temp.rid(26), pg_temp.ch(1), 'announcements', '{"en":"A","bg":"Б"}', '{"en":"x"}'), 'PT422', 'comms.errors.localizedRequired'), 'a body without bg is rejected');
select ok(tests.throws_code('u-s01', pg_temp.bc(pg_temp.rid(27), pg_temp.ch(1), 'announcements', format('{"en":"%s","bg":"Б"}', repeat('a', 161))), 'PT422', 'validation.tooLong'), 'a title over LIMIT_TITLE is rejected');
select ok(tests.throws_code('u-s01', pg_temp.bc(pg_temp.rid(28), pg_temp.ch(1), 'announcements', '{"en":"A","bg":"Б"}', format('{"en":"%s","bg":"Т"}', repeat('a', 1001))), 'PT422', 'validation.tooLong'), 'a body over LIMIT_NOTE is rejected');
select ok(tests.throws_code('u-s01', pg_temp.bc(pg_temp.rid(29), pg_temp.ch(1), lnk => '{"to":"//evil.example","entityType":"event","entityId":"e-1"}'), 'PT422', 'dbCore.errors.invalidLink'), 'a //evil link is rejected');
select ok(tests.throws_code('u-s01', pg_temp.bc(pg_temp.rid(30), pg_temp.ch(1), lnk => '{"to":"https://evil.example","entityType":"event","entityId":"e-1"}'), 'PT422', 'dbCore.errors.invalidLink'), 'an absolute URL link is rejected');
select ok(tests.throws_code('u-s01', pg_temp.bc(pg_temp.rid(31), pg_temp.ch(1), lnk => '{"to":"/events"}'), 'PT422', 'dbCore.errors.invalidLink'), 'a link without entity fields is rejected');
select ok(tests.throws_code('u-s01', pg_temp.bc(pg_temp.rid(32), format('{"scope":"chapter","chapterId":"%s"}', gen_random_uuid())), 'PT422', 'messages.validation.unknownChapter'), 'an unknown chapter is rejected');
select ok(tests.throws_code('u-s01', pg_temp.bc(pg_temp.rid(33), '{"scope":"galaxy"}'), 'PT422', 'comms.errors.invalidAudience'), 'an unknown audience scope is rejected');
select ok(tests.throws_code('u-s01', 'select public.notification_broadcast(null, ''{"scope":"national"}'', ''events'', ''{}'', ''{}'')', 'PT422', 'dbCore.errors.invalidInput'), 'a missing request id is rejected');
select is(pg_temp.call('u-s01', pg_temp.bc(pg_temp.rid(34), pg_temp.ch(1), lnk => '{"to":"/events","entityType":"event","entityId":"e-9","evil":1}')) is not null, true, 'a valid link is accepted');
select is((select tests.keys(link) from public.notification_broadcasts where request_id = pg_temp.rid(34)::uuid), array['entityId', 'entityType', 'to'], 'only the three link keys are stored');

-- audience and counts (request 1 was u-s01 -> ch-1, announcements)
create temp table b1 on commit drop as
select b.id, b.recipient_count, b.email_count from public.notification_broadcasts b where b.sent_by = tests.uid('u-s01') and b.request_id = pg_temp.rid(1)::uuid;
select is((select count(*)::int from b1), 1, 'the broadcast row exists once');
select is((select recipient_count from b1),
  (select count(*)::int from public.members m left join public.notification_prefs p on p.user_id = m.user_id
    where m.status = 'active' and m.chapter_id = 'c0a00000-0000-4000-8000-000000000001' and m.user_id <> tests.uid('u-s01')
      and coalesce((p.categories -> 'announcements' ->> 'inApp')::boolean, true)),
  'recipientCount is the active ch-1 members minus the sender, minus those with in-app off');
select is((select email_count from b1),
  (select count(*)::int from public.members m left join public.notification_prefs p on p.user_id = m.user_id
    where m.status = 'active' and m.chapter_id = 'c0a00000-0000-4000-8000-000000000001' and m.user_id <> tests.uid('u-s01')
      and coalesce((p.categories -> 'announcements' ->> 'email')::boolean, true)),
  'emailCount is the audience members with e-mail on');
select is((select count(*)::int from public.notifications n where n.broadcast_id = (select id from b1)), (select recipient_count from b1), 'recipientCount equals the in-app rows written');
select is((select count(*)::int from public.notifications n join public.members m on m.user_id = n.user_id
            where n.broadcast_id = (select id from b1)
              and (m.chapter_id <> 'c0a00000-0000-4000-8000-000000000001' or m.status <> 'active' or n.user_id = tests.uid('u-s01'))), 0,
  'the chapter audience holds no other chapter, no locked user and not the sender');
select is((select count(*)::int from public.notifications n where n.broadcast_id = (select id from b1) and n.user_id in (tests.uid('u-s10'), tests.uid('u-s11'), tests.uid('x-expelled'), tests.uid('u-p01'))), 0,
  'suspended, pending, expelled and ch-2 users are not notified');
select ok(tests.notified(tests.uid('u-s03'), 'comms.notifications.broadcast'), 'a ch-1 member is notified');
select is((select count(*)::int from public.email_outbox o where o.user_id = tests.uid('u-s08') and o.key = 'comms.notifications.broadcast'), 1, 'e-mail is queued only for the events broadcast, not the announcements ones, for a member with announcements e-mail off');

create temp table b9 on commit drop as
select b.id, b.recipient_count, b.email_count from public.notification_broadcasts b where b.sent_by = tests.uid('u-admin') and b.request_id = pg_temp.rid(9)::uuid;
select is((select recipient_count from b9), (select count(*)::int from public.members m left join public.notification_prefs p on p.user_id = m.user_id
    where m.status = 'active' and m.user_id <> tests.uid('u-admin') and coalesce((p.categories -> 'announcements' ->> 'inApp')::boolean, true)),
  'a national broadcast reaches all active members minus the sender');
select is((select count(*)::int from public.notifications n where n.broadcast_id = (select id from b9) and n.user_id in (tests.uid('u-s10'), tests.uid('u-s11'), tests.uid('x-expelled'))), 0, 'a national broadcast skips locked users');
select ok(exists (select 1 from public.notifications n where n.broadcast_id = (select id from b9) and n.user_id = tests.uid('u-p01')), 'a national broadcast reaches other chapters');

-- the audit row
select is((select count(*)::int from public.audit_log where action = 'notification.broadcast' and request_id = pg_temp.rid(1)::uuid), 1, 'exactly one notification.broadcast audit row');
select is((select entity_id || '/' || chapter_id || '/' || entity_type || '/' || actor_id from public.audit_log where request_id = pg_temp.rid(1)::uuid and action = 'notification.broadcast'),
  (select id::text from b1) || '/c0a00000-0000-4000-8000-000000000001/notification/' || tests.uid('u-s01'), 'the audit row carries the broadcast id, chapter, type and actor');
select is((select chapter_id from public.audit_log where request_id = pg_temp.rid(9)::uuid and action = 'notification.broadcast'), null, 'a national broadcast is audited without a chapter');
select is((select summary ->> 'key' from public.audit_log where request_id = pg_temp.rid(1)::uuid and action = 'notification.broadcast'), 'messages.audit.broadcast_other', 'the summary key is the plural form');
select is((select (summary -> 'params' ->> 'count')::int from public.audit_log where request_id = pg_temp.rid(1)::uuid and action = 'notification.broadcast'), (select recipient_count from b1), 'the summary carries the recipient count');
select is((select tests.keys(summary -> 'params' -> 'title') from public.audit_log where request_id = pg_temp.rid(1)::uuid and action = 'notification.broadcast'), array['bg', 'en'], 'the summary title is bilingual');
select is((select tests.keys(metadata) from public.audit_log where request_id = pg_temp.rid(1)::uuid and action = 'notification.broadcast'), array['broadcastId', 'category', 'emailCount', 'recipientCount', 'scope'], 'metadata holds ids and counts only');
select is(internal.audit_verify(), null, 'the audit chain is clean after the broadcasts');

-- replay and request-id rules
create temp table before_replay on commit drop as
select (select count(*) from public.notification_broadcasts) as bc, (select count(*) from public.notifications) as nn, (select count(*) from public.audit_log) as al;
select is(pg_temp.call('u-s01', pg_temp.bc(pg_temp.rid(1), pg_temp.ch(1))),
  jsonb_build_object('recipientCount', (select recipient_count from b1), 'emailCount', (select email_count from b1)), 'a replay returns the stored counts');
select is((select (count(*) = (select bc from before_replay) and (select count(*) from public.notifications) = (select nn from before_replay)
                  and (select count(*) from public.audit_log) = (select al from before_replay)) from public.notification_broadcasts), true, 'a replay writes no extra rows');
select ok(tests.throws_code('u-s03', pg_temp.bc(pg_temp.rid(1), pg_temp.ch(1)), 'PT403'), 'a replay still authorizes');
select ok(not tests.throws_code('u-admin', pg_temp.bc(pg_temp.rid(1), pg_temp.ch(1)), 'PT409'), 'another actor may use the same request id independently');
select is((select count(*)::int from public.notification_broadcasts where request_id = pg_temp.rid(1)::uuid), 2, 'two actors, two broadcasts for one request id');
select internal.audit_append('post.created', 'announcement', 'x-other', null, null, 'messages.audit.postCreated', '{}', '{}', tests.uid('u-s01'), false, pg_temp.rid(40)::uuid);
select ok(tests.throws_code('u-s01', pg_temp.bc(pg_temp.rid(40), pg_temp.ch(1)), 'PT409', 'dbCore.errors.requestIdReused'), 'the same request id under a different action is PT409');

-- the actor_role of a user with two roles is the foundation's primary role
select is((select l.actor_role from public.audit_log l where l.actor_id = tests.uid('x-multi') limit 1), (select internal.primary_role(tests.uid('x-multi'), l.at) from public.audit_log l where l.actor_id = tests.uid('x-multi') limit 1),
  'a user with two roles is audited with the primary role');

-- atomicity: a failing audit write leaves nothing behind
create function pg_temp.boom() returns trigger language plpgsql as $$ begin raise exception 'boom'; end $$;
create temp table before_boom on commit drop as
select (select count(*) from public.notification_broadcasts) as bc, (select count(*) from public.notifications) as nn;
create trigger zz_boom before insert on public.audit_log for each row execute function pg_temp.boom();
select ok(tests.throws_code('u-s01', pg_temp.bc(pg_temp.rid(50), pg_temp.ch(1)), 'P0001', 'boom'), 'a failing audit write fails the broadcast');
drop trigger zz_boom on public.audit_log;
select is((select (select count(*) from public.notification_broadcasts) = bc and (select count(*) from public.notifications) = nn from before_boom), true, 'no broadcast row or notification remains after a failed audit write');

-- rate limit: the fifth broadcast of an hour passes, the sixth is PT409, a later hour is free again
select tests.set_now(clock_timestamp() + interval '3 hours');
create temp table sent as select count(*)::int as n from public.notification_broadcasts where sent_by = tests.uid('u-national-officer') and created_at > internal.now() - interval '1 hour';
select is((select n from sent), 0, 'the hour window starts empty for the national coordinator');
do $$
begin
  for i in 1 .. 5 loop
    perform tests.rows_as('u-national-officer', pg_temp.bc(pg_temp.rid(100 + i), pg_temp.ch(5), 'resources'));
  end loop;
end $$;
select ok(tests.throws_code('u-national-officer', pg_temp.bc(pg_temp.rid(106), pg_temp.ch(5), 'resources'), 'PT409', 'comms.errors.rateLimited'), 'the sixth broadcast in an hour is PT409');
select tests.set_now(clock_timestamp() + interval '5 hours');
select ok(not tests.throws_code('u-national-officer', pg_temp.bc(pg_temp.rid(107), pg_temp.ch(5), 'resources'), 'PT409'), 'a broadcast after the hour is allowed again');

select * from finish();
rollback;
