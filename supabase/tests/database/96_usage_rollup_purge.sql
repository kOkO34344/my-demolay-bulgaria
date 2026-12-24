-- M2g.1: the roll-up matches the raw rows, is idempotent and follows a change; distinct users; minors land in
-- their own cells. The purge deletes only old, rolled-up days, cascades to the events, never touches the roll-up
-- and deletes nothing the second time.
begin;
select plan(13);

-- synthetic rows: three sessions on 2026-05-31 (Sofia), two people, one of them a minor
select tests.set_now('2026-05-31T08:00:00Z');
create temp table s on commit drop as
  select 'a1' as k, internal.usage_record_session(tests.uid('x-adult-member'), '192.0.2.1', 'BG', null, 'Sofia', null, null, 'Firefox', 'desktop') as id
  union all select 'a2', internal.usage_record_session(tests.uid('x-adult-member'), '192.0.2.1', 'BG', null, 'Sofia', null, null, 'Firefox', 'desktop')
  union all select 'm1', internal.usage_record_session(tests.uid('u-member'), '192.0.2.2', 'BG', null, 'Sofia', null, null, 'Safari', 'phone');
insert into public.usage_events (session_id, user_id, chapter_id, is_minor, occurred_at, kind, feature_key)
select s.id, x.user_id, x.chapter_id, x.is_minor, internal.now(), 'page', 'news'
  from s join public.usage_sessions x on x.id = s.id;
select tests.set_now('2026-06-01T08:00:00Z');

select cmp_ok(internal.usage_rollup(2), '>', 0, 'the roll-up writes cells');
select is((select sum(events)::int from public.usage_daily where day = '2026-05-31' and kind = 'login'), 3, 'sign-ins match the raw rows');
select is((select sum(users)::int from public.usage_daily where day = '2026-05-31' and kind = 'login' and not is_minor), 1, 'users counts distinct people');
select is((select sum(events)::int from public.usage_daily where day = '2026-05-31' and kind = 'login' and is_minor), 1, 'a minor''s sign-in is in the minor cells');
select is((select sum(events)::int from public.usage_daily where day = '2026-05-31' and kind = 'page' and feature_key = 'news'), 3, 'events match the raw rows');
create temp table before on commit drop as select day, kind, feature_key, chapter_id, country_code, city, device_class, is_minor, events, users, sessions from public.usage_daily;
select internal.usage_rollup(2);
select set_eq('select day, kind, feature_key, chapter_id, country_code, city, device_class, is_minor, events, users, sessions from public.usage_daily',
  'select * from before', 'a second run gives the same cells');
delete from public.usage_events where session_id = (select id from s where k = 'a2');
select internal.usage_rollup(2);
select is((select sum(events)::int from public.usage_daily where day = '2026-05-31' and kind = 'page'), 2, 'a changed raw row changes the rolled day');
select is_empty($$ select 1 from information_schema.columns where table_schema = 'public' and table_name = 'usage_daily'
  and column_name in ('user_id', 'ip', 'session_id') $$, 'the roll-up has no user id, IP or session id');

-- purge: a year later. The rolled day goes; a day that was never rolled stays.
select tests.set_now('2026-05-20T08:00:00Z');
create temp table unrolled on commit drop as
  select internal.usage_record_session(tests.uid('x-senior'), '198.51.100.9', 'BG', null, 'Plovdiv', null, null, 'Chrome', 'desktop') as id;
select tests.set_now('2027-06-15T08:00:00Z');
create temp table daily_before on commit drop as select count(*)::int as n from public.usage_daily;
select is(internal.usage_purge(), 3, 'the old sessions of rolled-up days are deleted');
select is((select count(*)::int from public.usage_events where session_id in (select id from s)), 0, 'their events went with them');
select is((select count(*)::int from public.usage_sessions where id = (select id from unrolled)), 1, 'an old session of a day not rolled up is kept');
select is((select count(*)::int from public.usage_daily), (select n from daily_before), 'the roll-up is untouched');
select is(internal.usage_purge(), 0, 'a second run deletes nothing');

select * from finish();
rollback;
