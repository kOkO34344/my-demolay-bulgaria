-- Helpdesk RPCs: create_ticket, reply_ticket, close_ticket, reopen_ticket, list_tickets, get_ticket and
-- queue_counts. Persona gating, existence masking, validation, the transition table (exhaustive), the caps
-- (5 open, 50 messages, 120 and 2000 characters), the own-ticket rule, replay and request-id reuse.
begin;
select plan(93);

select tests.set_now('2026-06-01 09:00:00+00');

create function pg_temp.mk(p text, p_role text) returns uuid language plpgsql as $$
begin
  insert into auth.users (id, email) values (tests.uid(p), p || '@example.org');
  insert into public.members (user_id, username, first_name_en, first_name_bg, last_name_en, last_name_bg, display_name_en, display_name_bg,
                              member_type, status, chapter_id, is_fictional)
  values (tests.uid(p), p, 'Test', 'Тест', p, p, 'Test ' || p, 'Тест ' || p, 'advisor', 'active', 'c0a00000-0000-4000-8000-000000000002', true);
  insert into public.role_assignments (user_id, role, scope_level, source) values (tests.uid(p), p_role, 'national', 'manual');
  return tests.uid(p);
end $$;
-- SQLSTATE|message|hint of the error a statement raises as a persona
create function pg_temp.err(p text, q text) returns text language plpgsql as $$
declare v_state text; v_msg text; v_hint text;
begin
  perform tests.as_persona(p);
  begin
    execute q;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text, v_hint = pg_exception_hint;
    perform tests.reset();
    return v_state || '|' || v_msg || '|' || coalesce(v_hint, '');
  end;
  perform tests.reset();
  return 'no error';
end $$;
create function pg_temp.call(p text, q text) returns jsonb language sql as $$
  select tests.rows_as(p, 'select ' || q || ' as r') -> 0 -> 'r'
$$;
create function pg_temp.tk(k text) returns uuid language sql as $$ select tests.uid(k) $$;
create function pg_temp.inp(subject text, body text default 'Some words', category text default 'other') returns text language sql as $$
  select format('%L::jsonb', jsonb_build_object('category', category, 'subject', subject, 'body', body)::text)
$$;
create function pg_temp.create_as(p text, subject text default 'A question') returns uuid language sql as $$
  select (pg_temp.call(p, format('public.create_ticket(%s)', pg_temp.inp(subject))) ->> 'id')::uuid
$$;
create function pg_temp.status(t uuid) returns text language sql as $$ select status from public.helpdesk_tickets where id = t $$;

alter table public.members disable trigger require_audit;
alter table public.role_assignments disable trigger require_audit;
select pg_temp.mk('x-test-exec', 'exec_director');
select pg_temp.mk('x-test-natrep', 'nat_rep');

-- ---- anon and locked accounts --------------------------------------------------------------
select ok(tests.throws_code('anon', 'select public.list_tickets(''{"scope":"mine"}'')', '42501'), 'anon cannot call list_tickets');
select ok(tests.throws_code('anon', format('select public.get_ticket(%L)', pg_temp.tk('tk-member-login')), '42501'), 'anon cannot call get_ticket');
select ok(tests.throws_code('anon', 'select public.create_ticket(''{}'')', '42501'), 'anon cannot call create_ticket');
select is(pg_temp.err('x-locked-pending', format('select public.create_ticket(%s)', pg_temp.inp('x'))), 'PT403|dbCore.errors.forbidden|account_inactive', 'a pending account cannot create');
select is(pg_temp.err('x-locked-suspended', 'select public.list_tickets(''{"scope":"mine"}'')'), 'PT403|dbCore.errors.forbidden|account_inactive', 'a suspended account cannot list');
select is(pg_temp.err('x-locked-expelled', format('select public.get_ticket(%L)', pg_temp.tk('tk-member-login'))), 'PT403|dbCore.errors.forbidden|account_inactive', 'an expelled account cannot read');

-- ---- create_ticket ----------------------------------------------------------------------------
create temp table made as select pg_temp.call('u-member', format('public.create_ticket(%s)', pg_temp.inp('Secret subject', 'Secret body', 'event'))) as t;
select is((select t ->> 'status' from made), 'open', 'a new ticket is open');
select is((select (t ->> 'messageCount')::int from made), 1, 'with one message');
select is((select t ->> 'lastSide' from made), 'requester', 'written by the requester');
select is((select t ->> 'chapterId' from made), 'c0a00000-0000-4000-8000-000000000001', 'in the requester home chapter');
select is((select t -> 'messages' -> 0 ->> 'body' from made), 'Secret body', 'the first message holds the body');
select is((select t -> 'messages' -> 0 ->> 'side' from made), 'requester', 'on the requester side');
select is((select t -> 'requester' ->> 'id' from made), tests.uid('u-member')::text, 'the requester is the caller');
select is(pg_temp.call('u-parent', format('public.create_ticket(%s)', pg_temp.inp('Parent question'))) ->> 'status', 'open', 'a parent can create');
select is(pg_temp.call('u-admin', format('public.create_ticket(%s)', pg_temp.inp('Admin question'))) ->> 'status', 'open', 'a system administrator can create');

-- validation (every field reported; keys of the app schemas)
select is(pg_temp.err('u-member', format('select public.create_ticket(%s)', pg_temp.inp(' ', 'ok'))), 'PT422|validation.required|', 'a blank subject is refused');
select is(pg_temp.err('u-member', format('select public.create_ticket(%s)', pg_temp.inp('ok', E' \n '))), 'PT422|validation.required|', 'a whitespace-only body is refused');
select is(pg_temp.err('u-member', format('select public.create_ticket(%s)', pg_temp.inp(repeat('s', 121)))), 'PT422|validation.tooLong|', 'a 121-character subject is refused');
select is(pg_temp.call('u-s12', format('public.create_ticket(%s)', pg_temp.inp(repeat('s', 120), repeat('b', 2000)))) ->> 'status', 'open', '120 and 2000 characters are accepted');
select is(pg_temp.err('u-member', format('select public.create_ticket(%s)', pg_temp.inp('ok', repeat('b', 2001)))), 'PT422|validation.tooLong|', 'a 2001-character body is refused');
select is(pg_temp.err('u-member', format('select public.create_ticket(%L::jsonb)', '{"category":"nope","subject":"s","body":"b"}')), 'PT422|validation.selectOption|', 'an unknown category is refused');
select is(pg_temp.err('u-member', 'select public.create_ticket(''{"category":"other"}'')'), 'PT422|validation.required|', 'missing text fields are refused');
select is((pg_temp.err('u-member', format('select public.create_ticket(%s)', pg_temp.inp(' ', ' '))) ~ '^PT422\|validation.required'), true, 'both blank fields give the required key');

-- ---- masking and permission ---------------------------------------------------------------------
select is(pg_temp.err('u-member', format('select public.get_ticket(%L)', pg_temp.tk('tk-parent-link'))), 'PT404|dbCore.errors.notFound|', 'another ticket is not found for a member');
select is(pg_temp.err('u-member', format('select public.reply_ticket(%L, ''x'')', pg_temp.tk('tk-parent-link'))), 'PT404|dbCore.errors.notFound|', 'reply is masked');
select is(pg_temp.err('u-member', format('select public.close_ticket(%L)', pg_temp.tk('tk-parent-link'))), 'PT404|dbCore.errors.notFound|', 'close is masked');
select is(pg_temp.err('u-member', format('select public.reopen_ticket(%L)', pg_temp.tk('tk-officer-export'))), 'PT404|dbCore.errors.notFound|', 'reopen is masked');
select is(pg_temp.err('u-member', format('select public.get_ticket(%L)', gen_random_uuid())), 'PT404|dbCore.errors.notFound|', 'an unknown id is not found');
select is(pg_temp.err('u-s12', format('select public.get_ticket(%L)', pg_temp.tk('tk-parent-link'))), 'PT404|dbCore.errors.notFound|', 'the chairman cannot read another person ticket');
select is(pg_temp.err('x-test-natrep', format('select public.get_ticket(%L)', pg_temp.tk('tk-parent-link'))), 'PT404|dbCore.errors.notFound|', 'a National Representative without helpdesk.answer gets not found');
select is(pg_temp.err('u-member', 'select public.list_tickets(''{"scope":"queue"}'')'), 'PT403|dbCore.errors.forbidden|permission_denied', 'a member has no queue');
select is(pg_temp.err('u-s12', 'select public.list_tickets(''{"scope":"queue"}'')'), 'PT403|dbCore.errors.forbidden|permission_denied', 'the chairman has no queue');
select is(pg_temp.err('x-test-natrep', 'select public.list_tickets(''{"scope":"queue"}'')'), 'PT403|dbCore.errors.forbidden|permission_denied', 'a National Representative has no queue');
select is(pg_temp.err('x-test-natrep', 'select public.queue_counts()'), 'PT403|dbCore.errors.forbidden|permission_denied', 'and no counts');
select is(pg_temp.err('u-member', 'select public.queue_counts()'), 'PT403|dbCore.errors.forbidden|permission_denied', 'a member has no counts');

-- ---- list_tickets ---------------------------------------------------------------------------------
select is(jsonb_array_length(pg_temp.call('u-member', 'public.list_tickets(''{"scope":"mine"}'')') -> 'items'), 2, 'a member lists their two tickets');
select is((pg_temp.call('u-member', 'public.list_tickets(''{"scope":"mine"}'')') -> 'items' -> 0 ->> 'subject'), 'Secret subject', 'newest first');
select is((pg_temp.call('u-member', 'public.list_tickets(''{"scope":"mine","status":"answered"}'')') ->> 'total')::int, 1, 'the status filter works and total counts the filtered set');
select is((pg_temp.call('u-admin', 'public.list_tickets(''{"scope":"queue"}'')') ->> 'total')::int, 8, 'the queue holds every ticket');
select is(array(select (i ->> 'status') from jsonb_array_elements(pg_temp.call('u-admin', 'public.list_tickets(''{"scope":"queue","status":"all","limit":4}'')') -> 'items') i)::text[],
  array['open', 'open', 'open', 'open'], 'the queue lists open tickets first');
select is(array(select (i ->> 'id') from jsonb_array_elements(pg_temp.call('u-admin', 'public.list_tickets(''{"scope":"queue","status":"open","limit":2}'')') -> 'items') i)::text[],
  array[pg_temp.tk('tk-parent-link')::text, pg_temp.tk('tk-treasurer-event')::text], 'the longest-waiting open ticket comes first');
select is(jsonb_array_length(pg_temp.call('u-admin', 'public.list_tickets(''{"scope":"queue","category":"event"}'')') -> 'items'), 2, 'the category filter works');
select is(pg_temp.call('u-admin', 'public.list_tickets(''{"scope":"queue","search":"ТЕЛЕФОН"}'')') -> 'items' -> 0 ->> 'id', pg_temp.tk('tk-member-login')::text, 'search is case-insensitive in Bulgarian');
select is(pg_temp.call('u-admin', 'public.list_tickets(''{"scope":"queue","search":"PHONE"}'')') -> 'items' -> 0 ->> 'id', pg_temp.tk('tk-member-login')::text, 'search matches message text in English');
select is((pg_temp.call('u-admin', 'public.list_tickets(''{"scope":"queue","search":"%"}'')') ->> 'total')::int, 0, 'a percent sign is literal');
select is((pg_temp.call('u-admin', 'public.list_tickets(''{"scope":"queue","search":"_"}'')') ->> 'total')::int, 0, 'an underscore is literal');
select is(jsonb_array_length(pg_temp.call('u-admin', 'public.list_tickets(''{"scope":"queue","limit":1,"offset":1}'')') -> 'items'), 1, 'limit and offset page the result');
select is(jsonb_array_length(pg_temp.call('u-admin', 'public.list_tickets(''{"scope":"queue","limit":1000}'')') -> 'items'), 8, 'a limit above 100 is capped, not refused');
select is(pg_temp.err('u-member', 'select public.list_tickets(''{}'')'), 'PT422|validation.selectOption|', 'a missing scope is refused');
select is(pg_temp.err('u-member', 'select public.list_tickets(''{"scope":"mine","status":"x"}'')'), 'PT422|validation.selectOption|', 'an unknown status is refused');
select is(tests.keys(pg_temp.call('u-member', 'public.list_tickets(''{"scope":"mine"}'')') -> 'items' -> 0 -> 'requester'), array['avatarUrl', 'displayName', 'id'], 'the requester is a person ref');

-- ---- get_ticket and queue_counts -------------------------------------------------------------------
select is(pg_temp.call('u-member', format('public.get_ticket(%L)', pg_temp.tk('tk-member-login'))) -> 'messages' -> 1 ->> 'side', 'staff', 'messages come oldest first');
select is(pg_temp.call('u-admin', 'public.queue_counts()'), '{"open": 6, "answered": 1}'::jsonb, 'the counts of an answerer');
select is(pg_temp.call('u-national-officer', 'public.queue_counts()'), '{"open": 6, "answered": 1}'::jsonb, 'the coordinator sees the same counts');
select is(pg_temp.call('x-test-exec', 'public.queue_counts()'), '{"open": 6, "answered": 1}'::jsonb, 'an Executive Director sees the same counts');
select is(pg_temp.call('x-test-exec', format('public.get_ticket(%L)', pg_temp.tk('tk-parent-link'))) ->> 'id', pg_temp.tk('tk-parent-link')::text, 'an Executive Director reads any ticket');

-- ---- reply_ticket: transitions (requester: open stays open, answered becomes open; staff: becomes answered) --
select is(pg_temp.call('u-parent', format('public.reply_ticket(%L, ''More details'')', pg_temp.tk('tk-parent-link'))) ->> 'status', 'open', 'requester reply: open stays open');
select is(pg_temp.call('u-member', format('public.reply_ticket(%L, ''Thanks'')', pg_temp.tk('tk-member-login'))) ->> 'status', 'open', 'requester reply: answered becomes open');
select is(pg_temp.call('u-admin', format('public.reply_ticket(%L, ''Fixed'')', pg_temp.tk('tk-parent-link'))) ->> 'status', 'answered', 'staff reply: open becomes answered');
select is(pg_temp.call('u-national-officer', format('public.reply_ticket(%L, ''Also seen'')', pg_temp.tk('tk-parent-link'))) ->> 'status', 'answered', 'staff reply: answered stays answered, any answerer may answer');
select is(pg_temp.call('u-admin', format('public.reply_ticket(%L, ''Fixed'')', pg_temp.tk('tk-parent-link'))) ->> 'lastSide', 'staff', 'the last side follows the writer');
select is((select message_count from public.helpdesk_tickets where id = pg_temp.tk('tk-parent-link')), 5, 'the message count follows the thread');
select is(pg_temp.err('u-admin', format('select public.reply_ticket(%L, ''x'')', pg_temp.tk('tk-officer-export'))), 'PT409|helpdeskDb.errors.invalidTransition|', 'staff cannot reply to a closed ticket');
select is(pg_temp.err('u-officer', format('select public.reply_ticket(%L, ''x'')', pg_temp.tk('tk-officer-export'))), 'PT409|helpdeskDb.errors.invalidTransition|', 'nor can the requester');
select is(pg_temp.err('u-admin', format('select public.reply_ticket(%L, '' '')', pg_temp.tk('tk-parent-link'))), 'PT422|validation.required|', 'an empty reply is refused');
select is(pg_temp.err('u-admin', format('select public.reply_ticket(%L, %L)', pg_temp.tk('tk-parent-link'), repeat('x', 2001))), 'PT422|validation.tooLong|', 'a reply over 2000 characters is refused');

-- the own-ticket rule: an answerer may close and reopen but never reply
create temp table own as select pg_temp.create_as('u-admin', 'My own') as id;
select is(pg_temp.err('u-admin', format('select public.reply_ticket(%L, ''Me again'')', (select id from own))), 'PT403|dbCore.errors.forbidden|self_action', 'an answerer cannot reply to their own ticket');
select is(pg_temp.call('u-admin', format('public.close_ticket(%L)', (select id from own))) ->> 'status', 'closed', 'but can close it');
select is(pg_temp.call('u-admin', format('public.reopen_ticket(%L)', (select id from own))) ->> 'status', 'open', 'and reopen it');
select is(pg_temp.err('u-national-officer', format('select public.reply_ticket(%L, ''hello'')', (select id from own))), 'no error', 'another answerer can answer it');

-- ---- close and reopen: the whole table ------------------------------------------------------------
select is(pg_temp.err('u-admin', format('select public.close_ticket(%L)', pg_temp.tk('tk-officer-export'))), 'PT409|helpdeskDb.errors.invalidTransition|', 'close: closed is refused');
select is(pg_temp.err('u-admin', format('select public.reopen_ticket(%L)', pg_temp.tk('tk-treasurer-event'))), 'PT409|helpdeskDb.errors.invalidTransition|', 'reopen: open is refused');
select is(pg_temp.err('u-admin', format('select public.reopen_ticket(%L)', pg_temp.tk('tk-parent-link'))), 'PT409|helpdeskDb.errors.invalidTransition|', 'reopen: answered is refused');
select is(pg_temp.call('u-admin', format('public.close_ticket(%L)', pg_temp.tk('tk-treasurer-event'))) ->> 'status', 'closed', 'close: open to closed (staff)');
select ok((select closed_at is not null from public.helpdesk_tickets where id = pg_temp.tk('tk-treasurer-event')), 'closing sets closed_at');
select is(pg_temp.call('u-parent', format('public.close_ticket(%L)', pg_temp.tk('tk-parent-link'))) ->> 'status', 'closed', 'close: answered to closed (requester)');
select is(pg_temp.call('u-treasurer', format('public.reopen_ticket(%L)', pg_temp.tk('tk-treasurer-event'))) ->> 'status', 'open', 'reopen: closed to open (requester)');
select ok((select closed_at is null from public.helpdesk_tickets where id = pg_temp.tk('tk-treasurer-event')), 'reopening clears closed_at');
select is(pg_temp.call('u-admin', format('public.reopen_ticket(%L)', pg_temp.tk('tk-parent-link'))) ->> 'status', 'open', 'reopen: closed to open (staff)');

-- ---- caps ------------------------------------------------------------------------------------------
select is((select count(*)::int from public.helpdesk_tickets where requester_id = tests.uid('u-s01')), 0, 'u-s01 starts without tickets');
select pg_temp.create_as('u-s01', 'T' || n) from generate_series(1, 5) n;
select is(pg_temp.err('u-s01', format('select public.create_ticket(%s)', pg_temp.inp('one more'))), 'PT422|helpdeskDb.errors.tooManyOpen|', 'the sixth open ticket is refused');
select is(pg_temp.call('u-s01', 'public.list_tickets(''{"scope":"mine"}'')') ->> 'total', '5', 'five tickets are held');
select pg_temp.call('u-s01', format('public.close_ticket(%L)', (select id from public.helpdesk_tickets where requester_id = tests.uid('u-s01') order by created_at, id limit 1)));
select is(pg_temp.err('u-s01', format('select public.create_ticket(%s)', pg_temp.inp('now it fits'))), 'no error', 'closing one frees a place');
select is(pg_temp.err('u-s01', format('select public.reopen_ticket(%L)', (select id from public.helpdesk_tickets where requester_id = tests.uid('u-s01') and status = 'closed'))),
  'PT422|helpdeskDb.errors.tooManyOpen|', 'reopening over the cap is refused');
select is(pg_temp.err('u-s01', format('select public.reopen_ticket(%L)', (select id from public.helpdesk_tickets where requester_id = tests.uid('u-s01') and status = 'open' limit 1))),
  'PT409|helpdeskDb.errors.invalidTransition|', 'the state is checked before the cap');
select is(pg_temp.err('u-admin', format('select public.reopen_ticket(%L)', (select id from public.helpdesk_tickets where requester_id = tests.uid('u-s01') and status = 'closed'))),
  'PT422|helpdeskDb.errors.tooManyOpen|', 'the cap protects the requester when staff reopen too');

-- the thread limit: 50 messages
create temp table thread as select pg_temp.create_as('u-s02', 'Long thread') as id;
select pg_temp.call('u-s02', format('public.reply_ticket(%L, %L)', (select id from thread), 'm' || n)) from generate_series(1, 49) n;
select is((select message_count from public.helpdesk_tickets where id = (select id from thread)), 50, 'a thread holds 50 messages');
select is(pg_temp.err('u-s02', format('select public.reply_ticket(%L, ''one more'')', (select id from thread))), 'PT409|helpdeskDb.errors.threadFull|', 'the 51st message is refused');
select is(pg_temp.err('u-admin', format('select public.reply_ticket(%L, ''one more'')', (select id from thread))), 'PT409|helpdeskDb.errors.threadFull|', 'for staff too');
select is(pg_temp.call('u-s02', format('public.close_ticket(%L)', (select id from thread))) ->> 'status', 'closed', 'a full thread can still be closed');

-- ---- replay of a request id ----------------------------------------------------------------------
select pg_temp.call('u-member', format('public.create_ticket(%s, %L)', pg_temp.inp('Replay me'), '22222222-2222-4222-8222-222222222222'));
select pg_temp.call('u-member', format('public.create_ticket(%s, %L)', pg_temp.inp('Replay me'), '22222222-2222-4222-8222-222222222222'));
select is((select count(*)::int from public.helpdesk_tickets where subject = 'Replay me'), 1, 'a replayed create writes one ticket');
select is((select count(*)::int from public.audit_log where request_id = '22222222-2222-4222-8222-222222222222'), 1, 'and one audit row');
select is(pg_temp.err('u-member', format('select public.close_ticket(%L, %L)', pg_temp.tk('tk-member-login'), '22222222-2222-4222-8222-222222222222')),
  'PT409|dbCore.errors.requestIdReused|', 'the same id for another action is a conflict');

select * from finish();
rollback;
