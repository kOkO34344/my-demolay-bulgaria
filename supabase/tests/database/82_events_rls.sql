-- Events RLS: who sees which rows of events, event_notes, rsvps and attendance; no write path for any role;
-- locked accounts see nothing; list_events returns exactly the RLS-visible set.
begin;
select plan(98);

-- number of rows the persona sees for a query over the public tables
create function pg_temp.n(p text, q text) returns int language sql as $$
  select (tests.rows_as(p, 'select count(*)::int as c from (' || q || ') x') -> 0 ->> 'c')::int
$$;

-- anon: a privilege error on every table of the item
select ok(tests.throws_code('anon', 'select 1 from public.' || t, '42501'), 'anon cannot read ' || t)
  from unnest(array['events', 'event_notes', 'rsvps', 'attendance', 'events_transitions']) t;

-- authenticated never reads the transitions table
select ok(tests.throws_code('u-s12', 'select 1 from public.events_transitions', '42501'), 'authenticated cannot read events_transitions');

-- u-member (17, ch-1): published and cancelled ch-1 events plus national events, no draft, no other chapter
select is(pg_temp.n('u-member', 'select 1 from public.events'), 12, 'u-member sees nine ch-1 events and three national events');
select is(pg_temp.n('u-member', $$ select 1 from public.events where status = 'draft' $$), 0, 'u-member sees no draft');
select is(pg_temp.n('u-member', $$ select 1 from public.events where chapter_id <> 'c0a00000-0000-4000-8000-000000000001' $$), 0, 'u-member sees no event of another chapter');
select is(pg_temp.n('u-member', $$ select 1 from public.events where status = 'cancelled' $$), 1, 'u-member sees the cancelled ch-1 event');
select is(pg_temp.n('u-member', 'select 1 from public.rsvps where user_id <> tests.uid(''u-member'')'), 0, 'u-member sees only their own replies');
select is(pg_temp.n('u-member', 'select 1 from public.rsvps'), 6, 'u-member sees their six own replies');
select is(pg_temp.n('u-member', 'select 1 from public.attendance'), 1, 'u-member sees only their own attendance row');
select is(pg_temp.n('u-member', 'select 1 from public.event_notes'), 0, 'u-member sees no organizer notes');

-- parents: ch-1 and national events, never replies, notes or attendance
select is(pg_temp.n('u-par1', 'select 1 from public.events'), 12, 'a linked parent sees ch-1 and national events');
select is(pg_temp.n('u-par1', 'select 1 from public.rsvps'), 0, 'a linked parent sees no replies');
select is(pg_temp.n('u-par1', 'select 1 from public.event_notes'), 0, 'a linked parent sees no notes');
select is(pg_temp.n('u-par1', 'select 1 from public.attendance'), 0, 'a linked parent sees no attendance (not even the child)');
select is(pg_temp.n('x-parent-unlinked', 'select 1 from public.events'), 12, 'an unlinked parent sees ch-1 and national events');
select is(pg_temp.n('x-parent-unlinked', 'select 1 from public.rsvps') + pg_temp.n('x-parent-unlinked', 'select 1 from public.attendance')
          + pg_temp.n('x-parent-unlinked', 'select 1 from public.event_notes'), 0, 'an unlinked parent sees no linked-child data');

-- x-ch2-chairman: ch-2 events and national events, nothing of ch-1
select is(pg_temp.n('x-ch2-chairman', 'select 1 from public.events'), 5, 'the ch-2 chairman sees two ch-2 events and three national events');
select is(pg_temp.n('x-ch2-chairman', $$ select 1 from public.events where chapter_id = 'c0a00000-0000-4000-8000-000000000001' $$), 0, 'the ch-2 chairman sees no ch-1 event');
select is(pg_temp.n('x-ch2-chairman', 'select 1 from public.rsvps where event_id = ''e2000000-0000-4000-8000-000000000014''::uuid'), 5, 'the ch-2 chairman sees the replies of a ch-2 event');
select is(pg_temp.n('x-ch2-chairman', 'select 1 from public.rsvps where event_chapter_id = ''c0a00000-0000-4000-8000-000000000001'''), 0, 'the ch-2 chairman sees no ch-1 reply');
select is(pg_temp.n('x-ch2-chairman', 'select 1 from public.attendance'), 0, 'the ch-2 chairman sees no ch-1 attendance');
select is(pg_temp.n('x-ch2-chairman', 'select 1 from public.event_notes'), 0, 'the ch-2 chairman sees no ch-1 note');

-- u-officer (ch_sec): no draft (no event.update), all ch-1 replies, ch-1 attendance, notes of own events only
select is(pg_temp.n('u-officer', 'select 1 from public.events'), 12, 'the secretary sees no ch-1 draft');
select is(pg_temp.n('u-officer', $$ select 1 from public.events where id = 'e2000000-0000-4000-8000-000000000007'::uuid $$), 0, 'the draft is hidden from the secretary');
select is(pg_temp.n('u-officer', 'select 1 from public.rsvps'), (select count(*)::int from public.rsvps where event_chapter_id = 'c0a00000-0000-4000-8000-000000000001' or user_id = tests.uid('u-officer')), 'the secretary sees every ch-1 reply (and their own replies)');
select is(pg_temp.n('u-officer', $$ select 1 from public.rsvps where status = 'not_going' $$), (select count(*)::int from public.rsvps where status = 'not_going' and event_chapter_id = 'c0a00000-0000-4000-8000-000000000001'), 'the secretary sees not_going replies');
select is(pg_temp.n('u-officer', 'select 1 from public.attendance'), 6, 'the secretary sees ch-1 attendance');
select is(pg_temp.n('u-officer', 'select 1 from public.event_notes'), (select count(*)::int from public.event_notes where event_organizer_id = tests.uid('u-officer')), 'the secretary sees notes of events they organize');

-- u-s01 (ch_mc) and u-s12 (ch_chairman): draft, notes and all ch-1 replies
select is(pg_temp.n('u-s01', 'select 1 from public.events where id = ''e2000000-0000-4000-8000-000000000007''::uuid'), 1, 'the master councilor sees the ch-1 draft');
select is(pg_temp.n('u-s01', 'select 1 from public.event_notes'), 2, 'the master councilor sees the notes');
select is(pg_temp.n('u-s01', 'select 1 from public.rsvps'), (select count(*)::int from public.rsvps where event_chapter_id = 'c0a00000-0000-4000-8000-000000000001' or user_id = tests.uid('u-s01')), 'the master councilor sees every ch-1 reply (and their own replies)');
select is(pg_temp.n('u-s12', 'select 1 from public.events where id = ''e2000000-0000-4000-8000-000000000007''::uuid'), 1, 'the chairman sees the ch-1 draft');
select is(pg_temp.n('u-s12', 'select 1 from public.event_notes'), 2, 'the chairman sees the notes');
select is(pg_temp.n('u-s12', 'select 1 from public.rsvps'), (select count(*)::int from public.rsvps where event_chapter_id = 'c0a00000-0000-4000-8000-000000000001' or user_id = tests.uid('u-s12')), 'the chairman sees every ch-1 reply (and their own replies)');
select is(pg_temp.n('u-s12', 'select 1 from public.events where chapter_id = ''c0a00000-0000-4000-8000-000000000002'''), 0, 'the ch-1 chairman sees no ch-2 event');

-- x-multi (ch_sec in ch-1, ch_treas in ch-2): ch_treas carries no event grant, so ch-2 stays closed
select is(pg_temp.n('x-multi', 'select 1 from public.events'), 12, 'the multi-chapter holder sees ch-1 and national events');
select is(pg_temp.n('x-multi', 'select 1 from public.rsvps where event_chapter_id = ''c0a00000-0000-4000-8000-000000000001'''), (select count(*)::int from public.rsvps where event_chapter_id = 'c0a00000-0000-4000-8000-000000000001'), 'ch_sec opens the ch-1 replies');
select is(pg_temp.n('x-multi', 'select 1 from public.rsvps where event_chapter_id = ''c0a00000-0000-4000-8000-000000000002'''), 0, 'ch_treas opens no ch-2 reply');

-- u-treasurer: no attendance, no notes
select is(pg_temp.n('u-treasurer', 'select 1 from public.attendance'), 0, 'the treasurer sees no attendance');
select is(pg_temp.n('u-treasurer', 'select 1 from public.event_notes'), 0, 'the treasurer sees no notes');

-- national roles: every event including drafts, every reply
select is(pg_temp.n('u-national-officer', 'select 1 from public.events'), (select count(*)::int from public.events), 'the national coordinator sees every event');
select is(pg_temp.n('u-admin', 'select 1 from public.events'), (select count(*)::int from public.events), 'the sysadmin sees every event');
select is(pg_temp.n('u-admin', 'select 1 from public.rsvps'), (select count(*)::int from public.rsvps), 'the sysadmin sees every reply');
select is(pg_temp.n('u-admin', 'select 1 from public.attendance'), (select count(*)::int from public.attendance), 'the sysadmin sees all attendance');
select is(pg_temp.n('u-admin', 'select 1 from public.event_notes'), (select count(*)::int from public.event_notes), 'the sysadmin sees all notes');
select is(pg_temp.n('x-nat-officer', 'select 1 from public.events where status = ''draft'''), 1, 'the national secretary sees the ch-1 draft');

-- pending, suspended and expelled accounts (the locked ones hold a role that grants nothing): zero rows everywhere
select is(pg_temp.n(p, 'select 1 from public.events') + pg_temp.n(p, 'select 1 from public.rsvps')
          + pg_temp.n(p, 'select 1 from public.attendance') + pg_temp.n(p, 'select 1 from public.event_notes'), 0, p || ' sees nothing')
  from unnest(array['u-s11', 'u-s10', 'x-expelled', 'x-locked-pending', 'x-locked-suspended', 'x-locked-expelled']) p;

-- no write path for any role
select ok(tests.throws_code(p, q, '42501'), p || ': ' || split_part(q, ' ', 1) || ' ' || split_part(q, ' ', 2) || ' ' || split_part(q, ' ', 3) || ' is refused')
  from unnest(array['u-member', 'u-s12', 'u-admin']) p
 cross join unnest(array[
   $$ insert into public.events (scope, category, starts_at, ends_at, organizer_id, created_by, title_en) values ('national', 'meeting', internal.now(), internal.now() + interval '1 hour', tests.uid('u-member'), tests.uid('u-member'), 'x') $$,
   'update public.events set capacity = 9999',
   'delete from public.events',
   $$ update public.rsvps set status = 'going' $$,
   $$ insert into public.event_notes (event_id, author_id, body) values ('e2000000-0000-4000-8000-000000000001'::uuid, tests.uid('u-s12'), 'x') $$,
   'delete from public.attendance']) q;

-- minors: another chapter's staff cannot reach the replies or attendance of u-s03
select is(pg_temp.n(p, 'select 1 from public.rsvps where user_id = tests.uid(''u-s03'')'), 0, p || ' cannot reach the replies of a ch-1 minor')
  from unnest(array['x-ch2-chairman', 'u-p01']) p;
select is(pg_temp.n(p, 'select 1 from public.attendance where user_id = tests.uid(''u-s03'')'), 0, p || ' cannot reach the attendance of a ch-1 minor')
  from unnest(array['x-ch2-chairman', 'u-p01']) p;

-- list_events returns exactly the rows the policy lets through
select is(tests.rows_as(p, $$ select e ->> 'id' as id from jsonb_array_elements(public.list_events('{"limit":100}') -> 'items') e order by 1 $$),
          tests.rows_as(p, 'select id::text as id from public.events order by 1'), 'list_events equals the RLS set for ' || p)
  from unnest(array['u-member', 'u-par1', 'x-parent-unlinked', 'x-ch2-chairman', 'u-officer', 'u-s01', 'u-s12', 'x-multi',
                    'u-treasurer', 'u-national-officer', 'u-admin', 'x-senior', 'u-p01', 'x-nat-officer']) p;

-- locked accounts are refused by the RPC
select ok(tests.throws_code(p, 'select public.list_events()', 'PT403', 'dbCore.errors.forbidden'), p || ' is refused by list_events')
  from unnest(array['u-s11', 'u-s10', 'x-expelled', 'x-locked-pending', 'x-locked-suspended', 'x-locked-expelled']) p;

select * from finish();
rollback;
