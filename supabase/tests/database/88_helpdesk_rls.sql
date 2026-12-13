-- Helpdesk row-level security: who reads which ticket and message (requester, answerers, everybody else),
-- locked accounts, anon, and the absence of any direct write path.
begin;
select plan(33);

select tests.set_now('2026-06-01 09:00:00+00');

-- synthetic holders of roles the persona catalogue does not carry (rolled back with the test)
create function pg_temp.mk(p text, p_role text) returns uuid language plpgsql as $$
begin
  insert into auth.users (id, email) values (tests.uid(p), p || '@example.org');
  insert into public.members (user_id, username, first_name_en, first_name_bg, last_name_en, last_name_bg, display_name_en, display_name_bg,
                              member_type, status, chapter_id, is_fictional)
  values (tests.uid(p), p, 'Test', 'Тест', p, p, 'Test ' || p, 'Тест ' || p, 'advisor', 'active', 'c0a00000-0000-4000-8000-000000000002', true);
  insert into public.role_assignments (user_id, role, scope_level, source) values (tests.uid(p), p_role, 'national', 'manual');
  return tests.uid(p);
end $$;
create function pg_temp.ids(p text, tbl text) returns int language sql as $$
  select jsonb_array_length(tests.rows_as(p, format('select id from public.%I', tbl)))
$$;
create function pg_temp.tk(k text) returns uuid language sql as $$ select tests.uid(k) $$;

alter table public.members disable trigger require_audit;
alter table public.role_assignments disable trigger require_audit;
alter table public.helpdesk_tickets disable trigger require_audit;
alter table public.helpdesk_messages disable trigger require_audit;
select pg_temp.mk('x-test-exec', 'exec_director');
select pg_temp.mk('x-test-natrep', 'nat_rep');
-- one ticket for each locked account (they once held a ticket, then were locked)
insert into public.helpdesk_tickets (id, requester_id, chapter_id, category, subject, status, message_count, last_side)
select tests.uid('tk-' || p), tests.uid(p), 'c0a00000-0000-4000-8000-000000000001', 'other', 'Locked ' || p, 'open', 1, 'requester'
  from unnest(array['x-locked-pending', 'x-locked-suspended', 'x-locked-expelled']) p;
insert into public.helpdesk_messages (ticket_id, author_id, side, body)
select tests.uid('tk-' || p), tests.uid(p), 'requester', 'Locked message' from unnest(array['x-locked-pending', 'x-locked-suspended', 'x-locked-expelled']) p;
-- a ch-2 ticket for the cross-chapter isolation case
insert into public.helpdesk_tickets (id, requester_id, chapter_id, category, subject, status, message_count, last_side)
values (tests.uid('tk-p01'), tests.uid('u-p01'), 'c0a00000-0000-4000-8000-000000000002', 'other', 'Chapter two ticket', 'open', 1, 'requester');
insert into public.helpdesk_messages (ticket_id, author_id, side, body) values (tests.uid('tk-p01'), tests.uid('u-p01'), 'requester', 'Chapter two message');

-- anon is denied everywhere
select ok(tests.throws_code('anon', 'select id from public.helpdesk_tickets', '42501'), 'anon cannot read tickets');
select ok(tests.throws_code('anon', 'select id from public.helpdesk_messages', '42501'), 'anon cannot read messages');

-- ordinary member: own ticket only
select is(pg_temp.ids('u-member', 'helpdesk_tickets'), 1, 'a member reads exactly their own ticket');
select is(tests.rows_as('u-member', 'select id from public.helpdesk_tickets') -> 0 ->> 'id', pg_temp.tk('tk-member-login')::text, 'and it is theirs');
select is(pg_temp.ids('u-member', 'helpdesk_messages'), 2, 'a member reads the two messages of their own thread');
select is(jsonb_array_length(tests.rows_as('u-member', format('select id from public.helpdesk_tickets where id = %L', pg_temp.tk('tk-parent-link')))), 0,
  'another person ticket is invisible to a member');
select is(jsonb_array_length(tests.rows_as('u-member', format('select id from public.helpdesk_messages where ticket_id = %L', pg_temp.tk('tk-parent-link')))), 0,
  'and so are its messages');
-- parent
select is(pg_temp.ids('u-parent', 'helpdesk_tickets'), 1, 'a parent reads their own ticket');
select is(pg_temp.ids('u-parent', 'helpdesk_messages'), 1, 'and its message');
-- cross-chapter requester isolation
select is(pg_temp.ids('u-p01', 'helpdesk_tickets'), 1, 'a ch-2 member reads only their own ticket');
select is(jsonb_array_length(tests.rows_as('u-p01', format('select id from public.helpdesk_tickets where id = %L', pg_temp.tk('tk-member-login')))), 0,
  'a ch-2 member cannot read a ch-1 ticket');
select is(jsonb_array_length(tests.rows_as('u-member', format('select id from public.helpdesk_tickets where id = %L', pg_temp.tk('tk-p01')))), 0,
  'a ch-1 member cannot read a ch-2 ticket');
-- chapter officers and the chairman are not answerers
select is(pg_temp.ids('u-s12', 'helpdesk_tickets'), 0, 'the chairman reads no ticket');
select is(pg_temp.ids('u-officer', 'helpdesk_tickets'), 1, 'a chapter secretary reads only their own ticket');

-- answerers read everything
select is(pg_temp.ids('u-admin', 'helpdesk_tickets'), 8, 'the system administrator reads every ticket');
select is(pg_temp.ids('u-admin', 'helpdesk_messages'), 11, 'and every message');
select is(pg_temp.ids('u-national-officer', 'helpdesk_tickets'), 8, 'the national coordinator reads every ticket');
select is(pg_temp.ids('x-test-exec', 'helpdesk_tickets'), 8, 'an Executive Director reads every ticket');
select is(pg_temp.ids('x-test-exec', 'helpdesk_messages'), 11, 'and every message');
select is(pg_temp.ids('x-test-natrep', 'helpdesk_tickets'), 0, 'a National Representative without helpdesk.answer reads nothing');
select is(pg_temp.ids('x-test-natrep', 'helpdesk_messages'), 0, 'and no message');

-- locked accounts read nothing, not even their own
select is(pg_temp.ids('x-locked-pending', 'helpdesk_tickets'), 0, 'a pending account reads no ticket');
select is(pg_temp.ids('x-locked-suspended', 'helpdesk_tickets'), 0, 'a suspended account reads no ticket');
select is(pg_temp.ids('x-locked-expelled', 'helpdesk_tickets'), 0, 'an expelled account reads no ticket');
select is(pg_temp.ids('x-locked-suspended', 'helpdesk_messages'), 0, 'a suspended account reads no message');

-- no direct write path
select ok(tests.throws_code('u-member', format('insert into public.helpdesk_tickets (requester_id, category, subject) values (%L, ''other'', ''x'')', tests.uid('u-member')), '42501'),
  'authenticated cannot insert a ticket directly');
select ok(tests.throws_code('u-admin', format('update public.helpdesk_tickets set status = ''closed'', closed_at = now() where id = %L', pg_temp.tk('tk-parent-link')), '42501'),
  'not even a system administrator can update a ticket directly');
select ok(tests.throws_code('u-admin', format('delete from public.helpdesk_tickets where id = %L', pg_temp.tk('tk-parent-link')), '42501'), 'nor delete one');
select ok(tests.throws_code('u-member', format('insert into public.helpdesk_messages (ticket_id, author_id, side, body) values (%L, %L, ''requester'', ''x'')', pg_temp.tk('tk-member-login'), tests.uid('u-member')), '42501'),
  'authenticated cannot insert a message directly');
select ok(tests.throws_code('u-admin', format('update public.helpdesk_messages set body = ''x'' where ticket_id = %L', pg_temp.tk('tk-member-login')), '42501'), 'nor edit a message');

-- messages are append-only even for the table owner
select throws_ok(format('update public.helpdesk_messages set body = ''edited'' where ticket_id = %L', pg_temp.tk('tk-member-login')), 'PT403', 'dbCore.errors.forbidden', 'a message cannot be updated');
select throws_ok(format('delete from public.helpdesk_messages where ticket_id = %L', pg_temp.tk('tk-member-login')), 'PT403', 'dbCore.errors.forbidden', 'a message cannot be deleted');

-- policies: named <table>_<cmd>_<who>, select only, none is using (true)
select is((select array_agg(policyname::text order by policyname) from pg_policies where tablename in ('helpdesk_tickets', 'helpdesk_messages')),
  array['helpdesk_messages_select_requester', 'helpdesk_messages_select_staff', 'helpdesk_tickets_select_requester', 'helpdesk_tickets_select_staff'],
  'exactly the four select policies exist');

select * from finish();
rollback;
