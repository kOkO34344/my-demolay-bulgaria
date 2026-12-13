-- Events attendance: who may record it, when, for whom (eligibility), atomic batches, audit and the sheet.
begin;
select plan(31);
select tests.set_now('2026-06-01T09:00:00Z');

create function pg_temp.ev(n int) returns text language sql as $$ select 'e2000000-0000-4000-8000-' || lpad(n::text, 12, '0') $$;
create function pg_temp.rec(p text, n int, recs jsonb) returns jsonb language sql as $$
  select tests.rows_as(p, format('select public.record_attendance(%L, %L::jsonb) as r', pg_temp.ev(n), recs)) -> 0 -> 'r'
$$;
create function pg_temp.fails(p text, n int, recs jsonb, code text, key text default null) returns boolean language sql as $$
  select tests.throws_code(p, format('select public.record_attendance(%L, %L::jsonb)', pg_temp.ev(n), recs), code, key)
$$;
create function pg_temp.one(u text, st text) returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object('userId', tests.uid(u), 'status', st))
$$;
create function pg_temp.rows(n int) returns int language sql as $$
  select count(*)::int from public.attendance where event_id = pg_temp.ev(n)::uuid
$$;

-- permission first
select ok(pg_temp.fails('u-member', 10, pg_temp.one('u-member', 'present'), 'PT403'), 'a member cannot record attendance');
select ok(pg_temp.fails('u-treasurer', 10, pg_temp.one('u-member', 'present'), 'PT403'), 'the treasurer cannot record attendance');
select ok(pg_temp.fails('x-ch2-chairman', 10, pg_temp.one('u-member', 'present'), 'PT404'), 'another chapter cannot even see the event');
select ok(tests.throws_code('anon', format('select public.record_attendance(%L, ''[]'')', pg_temp.ev(10)), '42501'), 'anon is denied');

-- the secretary records the parents evening
select is(pg_temp.rows(10), 0, 'the parents evening has no attendance yet');
select lives_ok(format($$ select tests.rows_as('u-officer', format('select public.record_attendance(%%L, %%L::jsonb)', %L, %L)) $$,
  pg_temp.ev(10), (pg_temp.one('u-member', 'present') || pg_temp.one('u-s05', 'excused'))::text), 'the secretary records two members');
select is(pg_temp.rows(10), 2, 'two rows are stored');
select is((select count(*)::int from public.audit_log where entity_type = 'event' and entity_id = pg_temp.ev(10) and action = 'attendance.recorded'), 1, 'one audit row for the batch');
select is((select metadata from public.audit_log where entity_type = 'event' and entity_id = pg_temp.ev(10) and action = 'attendance.recorded'),
  '{"count": 2, "present": 1, "absent": 0, "excused": 1}'::jsonb, 'the audit metadata has counts only, no names');
select is((select count(*)::int from public.attendance where event_id = pg_temp.ev(10)::uuid and recorded_by = tests.uid('u-officer')), 2, 'recorded_by is the caller');

-- a second call updates the same rows
select lives_ok(format($$ select tests.rows_as('u-officer', format('select public.record_attendance(%%L, %%L::jsonb)', %L, %L)) $$,
  pg_temp.ev(10), pg_temp.one('u-member', 'absent')::text), 'a second call changes a record');
select is(pg_temp.rows(10), 2, 'still one row per user');
select is((select status from public.attendance where event_id = pg_temp.ev(10)::uuid and user_id = tests.uid('u-member')), 'absent', 'the status was updated');

-- state rules
select ok(pg_temp.fails('u-officer', 2, pg_temp.one('u-member', 'present'), 'PT409', 'messages.errors.attendanceNotStarted'), 'a future event is not started');
select ok(pg_temp.fails('u-s12', 6, pg_temp.one('u-member', 'present'), 'PT409', 'eventsDb.errors.invalidTransition'), 'a cancelled event takes no attendance');
select ok(pg_temp.fails('u-s12', 7, pg_temp.one('u-member', 'present'), 'PT409', 'eventsDb.errors.invalidTransition'), 'a draft takes no attendance');

-- eligibility; nothing from a failing batch is stored
select ok(pg_temp.fails('u-officer', 10, pg_temp.one('u-s01', 'present') || pg_temp.one('u-p01', 'present'), 'PT422', 'messages.errors.attendanceNotEligible'),
  'a member of another chapter without a reply is not eligible');
select is(pg_temp.rows(10), 2, 'nothing of the failing batch was stored');
select ok(pg_temp.fails('u-officer', 10, pg_temp.one('u-par1', 'present'), 'PT422', 'messages.errors.attendanceNotEligible'), 'a parent is not eligible');
select ok(pg_temp.fails('u-officer', 10, pg_temp.one('u-s10', 'present'), 'PT422', 'messages.errors.attendanceNotEligible'), 'a suspended member is not eligible');
select ok(pg_temp.fails('u-officer', 10, pg_temp.one('x-expelled', 'present'), 'PT422', 'messages.errors.attendanceNotEligible'), 'an expelled member is not eligible');
select lives_ok(format($$ select tests.rows_as('u-officer', format('select public.record_attendance(%%L, %%L::jsonb)', %L, %L)) $$,
  pg_temp.ev(10), pg_temp.one('x-senior', 'present')::text), 'a senior member is eligible');
select ok(pg_temp.fails('u-officer', 10, pg_temp.one('u-s01', 'late'), 'PT422'), 'an unknown status is refused');
select ok(pg_temp.fails('u-officer', 10, '[]'::jsonb, 'PT422'), 'an empty batch is refused');

-- a national event: an outsider who replied is eligible
select lives_ok(format($$ select tests.rows_as('u-national-officer', format('select public.record_attendance(%%L, %%L::jsonb)', %L, %L)) $$,
  pg_temp.ev(13), pg_temp.one('u-p01', 'present')::text), 'a member of another chapter who replied is eligible on a national event');
select ok(pg_temp.fails('u-national-officer', 13, pg_temp.one('u-p02', 'present'), 'PT422', 'messages.errors.attendanceNotEligible'),
  'a walk-in without a reply is not eligible on a national event');

-- the sheet
select ok(tests.throws_code('u-member', format('select public.event_attendance_sheet(%L)', pg_temp.ev(10)), 'PT403'), 'a member cannot read the sheet');
select ok(tests.throws_code('x-ch2-chairman', format('select public.event_attendance_sheet(%L)', pg_temp.ev(10)), 'PT404'), 'another chapter cannot read the sheet');
select is((select count(*)::int from jsonb_array_elements(tests.rows_as('u-officer', format('select public.event_attendance_sheet(%L) as s', pg_temp.ev(10))))),
  (select count(*)::int from internal.event_eligible_attendees(pg_temp.ev(10)::uuid)), 'the sheet lists every eligible person');
select is(tests.rows_as('u-officer', format($$ select s -> 'person' ->> 'id' as id from public.event_attendance_sheet(%L) s where (s ->> 'chapterId') is not null limit 1 $$, pg_temp.ev(10))) -> 0 is not null, true, 'the sheet has rows');
select is((tests.rows_as('u-officer', format($$ select s -> 'record' ->> 'status' as st from public.event_attendance_sheet(%L) s where s -> 'person' ->> 'id' = tests.uid('u-member')::text $$, pg_temp.ev(10))) -> 0 ->> 'st'),
  'absent', 'the record is joined to the person');

select * from finish();
rollback;
