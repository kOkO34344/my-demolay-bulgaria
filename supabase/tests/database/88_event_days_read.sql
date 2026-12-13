-- obligatory_day_events(p_year): who sees which tagged event, drafts and cancelled events excluded, the Sofia
-- year boundaries, the year range, ordering, locked accounts, anon and the exact keys.
begin;
select plan(27);
select tests.set_now('2026-06-01T09:00:00Z');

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
create function pg_temp.ev(n int) returns uuid language sql as $$ select ('e2000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
-- the event ids of the answer, in order
create function pg_temp.ids(p text, y int) returns text[] language sql as $$
  select coalesce(array_agg(i ->> 'eventId' order by ord), '{}') from jsonb_array_elements(
    tests.rows_as(p, format('select public.obligatory_day_events(%s) as r', y)) -> 0 -> 'r' -> 'items') with ordinality t (i, ord)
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

-- fixtures: tag more events (the seed tags 3, 10 and 15); event 7 is a draft, event 6 is cancelled
alter table public.events disable trigger require_audit;
alter table public.members disable trigger require_audit;
alter table public.role_assignments disable trigger require_audit;
update public.events set obligatory_day = 'devotional' where id = pg_temp.ev(7);                 -- ch-1 draft
update public.events set obligatory_day = 'educational' where id = pg_temp.ev(6);               -- ch-1 cancelled
update public.events set obligatory_day = 'government' where id = pg_temp.ev(11);               -- national, 2026-07
update public.events set obligatory_day = 'frank_land' where id = pg_temp.ev(16);               -- ch-3
update public.events set obligatory_day = 'devotional', starts_at = timestamptz '2026-12-31 23:30:00+02', ends_at = timestamptz '2026-12-31 23:45:00+02',
  registration_deadline = null where id = pg_temp.ev(14);                                         -- ch-2, last Sofia minutes of 2026
update public.events set obligatory_day = 'educational', starts_at = timestamptz '2027-01-01 00:30:00+02', ends_at = timestamptz '2027-01-01 01:30:00+02',
  registration_deadline = null where id = pg_temp.ev(17);                                         -- ch-4, first Sofia minutes of 2027
select pg_temp.mk('x-test-exec', 'exec_director');

create temp table audit_mark as select coalesce(max(seq), 0) as m from public.audit_log;

-- anon, inactive, year range
select ok(tests.throws_code('anon', 'select public.obligatory_day_events(2026)', '42501'), 'anon cannot call it');
select is(pg_temp.err('x-locked-suspended', 'select public.obligatory_day_events(2026)'), 'PT403|dbCore.errors.forbidden|account_inactive', 'a suspended account is refused');
select is(pg_temp.err('x-locked-pending', 'select public.obligatory_day_events(2026)'), 'PT403|dbCore.errors.forbidden|account_inactive', 'a pending account is refused');
select is(pg_temp.err('u-member', 'select public.obligatory_day_events(1999)'), 'PT422|validation.invalid|', 'a year before 2000 is refused');
select is(pg_temp.err('u-member', 'select public.obligatory_day_events(2101)'), 'PT422|validation.invalid|', 'a year after 2100 is refused');
select is(pg_temp.err('u-member', 'select public.obligatory_day_events(2000)'), 'no error', '2000 is accepted');
select is(pg_temp.err('u-member', 'select public.obligatory_day_events(2100)'), 'no error', 'and 2100');

-- an ordinary ch-1 member: own chapter and national events, published and tagged only, earliest first
select is(pg_temp.ids('u-member', 2026), array[pg_temp.ev(10)::text, pg_temp.ev(3)::text, pg_temp.ev(11)::text], 'a ch-1 member sees the parents evening, Day of Comfort and the national day, in date order');
select ok(not pg_temp.ev(7)::text = any (pg_temp.ids('u-member', 2026)), 'a draft is excluded');
select ok(not pg_temp.ev(6)::text = any (pg_temp.ids('u-s12', 2026)), 'a cancelled event is excluded, even for the chairman');
select ok(not pg_temp.ev(7)::text = any (pg_temp.ids('u-s12', 2026)), 'drafts are excluded even for a chapter manager');
select ok(not pg_temp.ev(16)::text = any (pg_temp.ids('u-member', 2026)), 'another chapter is excluded');
select ok(not pg_temp.ev(15)::text = any (pg_temp.ids('u-member', 2026)), 'including the ch-2 wreath laying');
-- a parent: what can_view_event_row allows
select is(pg_temp.ids('u-parent', 2026), pg_temp.ids('u-member', 2026), 'a parent sees what a member of the chapter sees');
-- ch-2 member
select ok(pg_temp.ev(15)::text = any (pg_temp.ids('u-p01', 2026)) and pg_temp.ev(11)::text = any (pg_temp.ids('u-p01', 2026)), 'a ch-2 member sees the wreath laying and the national day');
select ok(not pg_temp.ev(3)::text = any (pg_temp.ids('u-p01', 2026)), 'but not the ch-1 day of comfort');
-- coordinator, sysadmin and an Executive Director: every chapter
select is(pg_temp.ids('u-national-officer', 2026), array[pg_temp.ev(15)::text, pg_temp.ev(10)::text, pg_temp.ev(16)::text, pg_temp.ev(3)::text, pg_temp.ev(11)::text, pg_temp.ev(14)::text],
  'the coordinator sees every chapter, ordered by start');
select is(pg_temp.ids('u-admin', 2026), pg_temp.ids('u-national-officer', 2026), 'so does the system administrator');
select is(pg_temp.ids('x-test-exec', 2026), pg_temp.ids('u-national-officer', 2026), 'and an Executive Director');
-- Sofia year boundaries
select ok(pg_temp.ev(14)::text = any (pg_temp.ids('u-admin', 2026)), '31 December 23:30 Sofia belongs to 2026');
select ok(not pg_temp.ev(17)::text = any (pg_temp.ids('u-admin', 2026)), '1 January 00:30 Sofia does not');
select is(pg_temp.ids('u-admin', 2027), array[pg_temp.ev(17)::text], '1 January 00:30 Sofia belongs to the new year (it is 22:30 UTC on 31 December)');
select is(pg_temp.ids('u-admin', 2025), '{}'::text[], 'a year with no tagged events is empty');
-- keys and values
select is(tests.keys(tests.rows_as('u-admin', 'select public.obligatory_day_events(2026) as r') -> 0 -> 'r'), array['items'], 'the answer is {items}');
select is(tests.keys(tests.rows_as('u-admin', 'select public.obligatory_day_events(2026) as r') -> 0 -> 'r' -> 'items' -> 0), array['chapterId', 'day', 'endsAt', 'eventId', 'scope', 'startsAt', 'title'], 'an item holds exactly the ObligatoryDayEvent keys');
select is(tests.rows_as('u-member', 'select public.obligatory_day_events(2026) as r') -> 0 -> 'r' -> 'items' -> 1,
  jsonb_build_object('eventId', pg_temp.ev(3), 'chapterId', 'c0a00000-0000-4000-8000-000000000001', 'scope', 'chapter', 'day', 'comfort',
    'title', jsonb_build_object('en', 'Day of Comfort: care home visit', 'bg', 'Ден на утехата: посещение в дом за възрастни'),
    'startsAt', internal.iso((select starts_at from public.events where id = pg_temp.ev(3))), 'endsAt', internal.iso((select ends_at from public.events where id = pg_temp.ev(3)))),
  'Day of Comfort carries its day, titles and times');
select is((select count(*)::int from public.audit_log where seq > (select m from audit_mark)), 0, 'a read writes no audit row');

select * from finish();
rollback;
