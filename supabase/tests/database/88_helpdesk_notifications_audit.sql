-- Helpdesk notifications and audit: recipients, links, empty params, the actor excluded, no ticket text in
-- notifications, the e-mail outbox or the audit log, the audit rows and their metadata, the staff-read audit
-- (get_ticket), and an intact audit chain.
begin;
select plan(47);

select tests.set_now('2026-06-01 09:00:00+00');

create function pg_temp.call(p text, q text) returns jsonb language sql as $$
  select tests.rows_as(p, 'select ' || q || ' as r') -> 0 -> 'r'
$$;
create function pg_temp.tk(k text) returns uuid language sql as $$ select tests.uid(k) $$;
create function pg_temp.nts(u text, t uuid) returns jsonb language sql as $$
  select coalesce(jsonb_agg(to_jsonb(n) order by n.created_at, n.id), '[]'::jsonb) from public.notifications n
   where n.user_id = tests.uid(u) and n.link ->> 'entityId' = t::text
$$;
create function pg_temp.has(u text, t uuid, k text) returns int language sql as $$
  select count(*)::int from public.notifications n where n.user_id = tests.uid(u) and n.link ->> 'entityId' = t::text and n.title ->> 'key' = k || '.title'
$$;
create function pg_temp.audit(a text, t uuid) returns setof public.audit_log language sql as $$
  select * from public.audit_log where action = a and entity_id = t::text order by seq
$$;
create function pg_temp.mk(p text, p_role text) returns uuid language plpgsql as $$
begin
  insert into auth.users (id, email) values (tests.uid(p), p || '@example.org');
  insert into public.members (user_id, username, first_name_en, first_name_bg, last_name_en, last_name_bg, display_name_en, display_name_bg,
                              member_type, status, chapter_id, is_fictional)
  values (tests.uid(p), p, 'Test', 'Тест', p, p, 'Test ' || p, 'Тест ' || p, 'advisor', 'active', 'c0a00000-0000-4000-8000-000000000002', true);
  insert into public.role_assignments (user_id, role, scope_level, source) values (tests.uid(p), p_role, 'national', 'manual');
  return tests.uid(p);
end $$;

-- email_outbox rows for every category, so a leak into the outbox would show up
select tests.set_prefs(p, '{"categories":{"system":{"inApp":true,"email":true}}}'::jsonb)
  from unnest(array['u-admin', 'u-national-officer', 'u-member', 'u-parent', 'u-treasurer', 'u-officer']) p;

-- ---- create ------------------------------------------------------------------------------------------
create temp table made as select pg_temp.call('u-member', $$public.create_ticket('{"category":"data","subject":"Secret subject","body":"Secret body"}')$$) as t;
create temp table tid as select (t ->> 'id')::uuid as id from made;
select is(jsonb_array_length(pg_temp.nts('u-admin', (select id from tid))), 1, 'the system administrator is notified of a new ticket');
select is(jsonb_array_length(pg_temp.nts('u-national-officer', (select id from tid))), 1, 'so is the national coordinator');
select is(jsonb_array_length(pg_temp.nts('u-member', (select id from tid))), 0, 'the requester is not');
select is(jsonb_array_length(pg_temp.nts('u-s12', (select id from tid))), 0, 'the chairman is not');
select is(pg_temp.nts('u-admin', (select id from tid)) -> 0 -> 'link', jsonb_build_object('to', '/helpdesk/queue?ticket=' || (select id from tid), 'entityType', 'ticket', 'entityId', (select id::text from tid)), 'the link opens the queue on the ticket');
select is(pg_temp.nts('u-admin', (select id from tid)) -> 0 ->> 'category', 'system', 'the category is system');
select is(pg_temp.nts('u-admin', (select id from tid)) -> 0 -> 'title', '{"kind":"key","key":"helpdeskDb.notifications.newTicket.title","params":{}}'::jsonb, 'the title is the generic key with no params');
select is(pg_temp.nts('u-admin', (select id from tid)) -> 0 -> 'body', '{"kind":"key","key":"helpdeskDb.notifications.newTicket.body","params":{}}'::jsonb, 'the body too');
select is(pg_temp.nts('u-admin', (select id from tid)) -> 0 ->> 'actor_id', tests.uid('u-member')::text, 'the actor is recorded');
-- an answerer raising a ticket does not notify themselves
create temp table own as select (pg_temp.call('u-admin', $$public.create_ticket('{"category":"other","subject":"Own","body":"Own body"}')$$) ->> 'id')::uuid as id;
select is(jsonb_array_length(pg_temp.nts('u-admin', (select id from own))), 0, 'the actor is excluded when an answerer raises a ticket');
select is(jsonb_array_length(pg_temp.nts('u-national-officer', (select id from own))), 1, 'but the other answerers are notified');

-- audit of create
select is((select count(*)::int from pg_temp.audit('helpdesk.ticket_created', (select id from tid))), 1, 'one ticket_created audit row');
select is((select entity_type from pg_temp.audit('helpdesk.ticket_created', (select id from tid))), 'ticket', 'entity type ticket');
select is((select chapter_id::text from pg_temp.audit('helpdesk.ticket_created', (select id from tid))), 'c0a00000-0000-4000-8000-000000000001', 'in the requester chapter');
select is(tests.keys((select metadata from pg_temp.audit('helpdesk.ticket_created', (select id from tid)))), array['category', 'messageCount'], 'metadata holds the category and the count only');
select is((select summary ->> 'key' from pg_temp.audit('helpdesk.ticket_created', (select id from tid))), 'helpdeskDb.audit.created', 'summary key created');
select is((select actor_id::text from pg_temp.audit('helpdesk.ticket_created', (select id from tid))), tests.uid('u-member')::text, 'the actor is the requester');

-- ---- staff reply ---------------------------------------------------------------------------------------
select pg_temp.call('u-admin', format('public.reply_ticket(%L, ''Answer text'')', (select id from tid)));
select is(jsonb_array_length(pg_temp.nts('u-member', (select id from tid))), 1, 'the requester hears about a staff reply');
select is(pg_temp.nts('u-member', (select id from tid)) -> 0 -> 'link' ->> 'to', '/helpdesk?ticket=' || (select id from tid), 'with a link to their ticket');
select is(pg_temp.nts('u-member', (select id from tid)) -> 0 -> 'title' ->> 'key', 'helpdeskDb.notifications.staffReplied.title', 'staffReplied');
select is(pg_temp.nts('u-member', (select id from tid)) -> 0 -> 'title' -> 'params', '{}'::jsonb, 'with no params');
select is(jsonb_array_length(pg_temp.nts('u-national-officer', (select id from tid))), 1, 'other answerers are not told again (only the new-ticket note)');
select is((select count(*)::int from pg_temp.audit('helpdesk.ticket_replied', (select id from tid))), 1, 'one ticket_replied audit row');
select is(tests.keys((select metadata from pg_temp.audit('helpdesk.ticket_replied', (select id from tid)))), array['category', 'messageCount'], 'its metadata holds no text');
select is((select (metadata ->> 'messageCount')::int from pg_temp.audit('helpdesk.ticket_replied', (select id from tid))), 2, 'and the new count');

-- ---- requester reply -----------------------------------------------------------------------------------
select pg_temp.call('u-member', format('public.reply_ticket(%L, ''Thanks'')', (select id from tid)));
select is(jsonb_array_length(pg_temp.nts('u-admin', (select id from tid))), 2, 'answerers hear about a requester reply');
select is(pg_temp.has('u-admin', (select id from tid), 'helpdeskDb.notifications.requesterReplied'), 1, 'requesterReplied');
select is((select count(*)::int from public.notifications n where n.user_id = tests.uid('u-admin') and n.link ->> 'entityId' = (select id::text from tid) and n.link ->> 'to' = '/helpdesk/queue?ticket=' || (select id from tid)), 2, 'with the queue link (the new-ticket note and this one)');

-- ---- close and reopen -------------------------------------------------------------------------------------
select pg_temp.call('u-admin', format('public.close_ticket(%L)', (select id from tid)));
select is(pg_temp.has('u-member', (select id from tid), 'helpdeskDb.notifications.closed'), 1, 'staff closing notifies the requester');
select is((select count(*)::int from pg_temp.audit('helpdesk.ticket_closed', (select id from tid))), 1, 'one ticket_closed audit row');
select pg_temp.call('u-member', format('public.reopen_ticket(%L)', (select id from tid)));
select is(pg_temp.has('u-admin', (select id from tid), 'helpdeskDb.notifications.reopened'), 1, 'the requester reopening notifies the answerers');
select is((select count(*)::int from pg_temp.audit('helpdesk.ticket_reopened', (select id from tid))), 1, 'one ticket_reopened audit row');
-- a requester closing their own ticket notifies nobody; staff reopening notifies the requester
select pg_temp.call('u-member', format('public.close_ticket(%L)', (select id from tid)));
select is(pg_temp.has('u-admin', (select id from tid), 'helpdeskDb.notifications.closed'), 0, 'a requester closing the ticket sends no notification');
select pg_temp.call('u-admin', format('public.reopen_ticket(%L)', (select id from tid)));
select is((select count(*)::int from public.notifications n where n.user_id = tests.uid('u-member') and n.link ->> 'entityId' = (select id::text from tid) and n.link ->> 'to' = '/helpdesk?ticket=' || (select id from tid)), 3, 'staff reopening notifies the requester with their link');

-- ---- no ticket text anywhere else ---------------------------------------------------------------------------
select is((select count(*)::int from public.notifications n where n.link ->> 'entityId' = (select id::text from tid)
            and (n.title::text || n.body::text) ~* '(secret|answer text|thanks)'), 0, 'no ticket text in any notification');
select is((select count(*)::int from public.email_outbox o where o.key like 'helpdeskDb.%' and o.params::text ~* '(secret|answer text|thanks)'), 0, 'no ticket text in the e-mail outbox');
select ok((select count(*) from public.email_outbox o where o.key like 'helpdeskDb.%') > 0, 'the outbox does receive the generic notifications');
select is((select count(*)::int from public.email_outbox o where o.key like 'helpdeskDb.%' and o.params <> '{}'::jsonb), 0, 'and they carry empty params');
select is((select count(*)::int from public.audit_log a where a.entity_type = 'ticket' and (a.summary::text || a.metadata::text) ~* '(secret|answer text|thanks|subject)'), 0, 'no ticket text in the audit log');

-- ---- staff reads are audited ------------------------------------------------------------------------------------
select pg_temp.call('u-member', format('public.get_ticket(%L)', (select id from tid)));
select is((select count(*)::int from pg_temp.audit('helpdesk.ticket_viewed', (select id from tid))), 0, 'the owner reading their ticket writes nothing');
select pg_temp.call('u-admin', format('public.get_ticket(%L)', (select id from tid)));
select is((select count(*)::int from pg_temp.audit('helpdesk.ticket_viewed', (select id from tid))), 1, 'an answerer reading it writes exactly one entry');
select is((select metadata from pg_temp.audit('helpdesk.ticket_viewed', (select id from tid))),
  jsonb_build_object('category', 'data', 'messageCount', 3, 'requesterId', tests.uid('u-member')), 'with ids, the category and the count only');
select pg_temp.call('u-admin', format('public.get_ticket(%L)', (select id from own)));
select is((select count(*)::int from pg_temp.audit('helpdesk.ticket_viewed', (select id from own))), 0, 'an answerer reading their own ticket writes nothing');
select pg_temp.call('u-admin', 'public.list_tickets(''{"scope":"queue"}'')');
select pg_temp.call('u-admin', 'public.queue_counts()');
select is((select count(*)::int from public.audit_log where action = 'helpdesk.ticket_viewed'), 1, 'lists and counts are not audited');
select is((select count(*)::int from public.audit_log a where a.entity_type = 'ticket' and a.action not like 'helpdesk.%'), 0, 'only helpdesk actions use the ticket entity type');
select is(internal.audit_verify(), null::bigint, 'the audit chain is intact');
select is((select count(*)::int from internal.require_audit_registry where table_name in ('public.helpdesk_tickets'::regclass, 'public.helpdesk_messages'::regclass)), 2, 'both tables are guarded at commit');

select * from finish();
rollback;
