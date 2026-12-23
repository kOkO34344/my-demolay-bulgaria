-- M2i.1: the abuse guards of add_event, enforced in SQL: per hour, per day, upcoming per chapter, and the configured numbers.
begin;
select plan(12);
select tests.set_now('2026-06-01T09:00:00Z');

create function pg_temp.inp(n int default 0) returns jsonb language sql as $$
  select jsonb_build_object(
    'translations', jsonb_build_object('bg', jsonb_build_object('title', 'Ограничение ' || n, 'summary', '', 'description', '')),
    'scope', 'chapter', 'chapterId', 'c0a00000-0000-4000-8000-000000000001', 'category', 'social',
    'startsAt', '2026-07-01T15:00:00.000Z', 'endsAt', '2026-07-01T17:00:00.000Z',
    'location', jsonb_build_object('name', jsonb_build_object('en', '', 'bg', 'Зала'), 'address', jsonb_build_object('en', '', 'bg', ''), 'online', false, 'url', null),
    'capacity', null, 'registrationDeadline', null, 'participantVisibility', 'organizers')
$$;
create function pg_temp.add(p text, n int default 0) returns text language sql as $$
  select tests.rows_as(p, format('select public.add_event(%L::jsonb) as e', pg_temp.inp(n))) -> 0 -> 'e' ->> 'id'
$$;
create function pg_temp.err(p text, n int default 0) returns text language plpgsql as $$
declare v_state text; v_msg text; v_hint text; v_in jsonb := pg_temp.inp(n);
begin
  perform tests.as_persona(p);
  begin
    perform public.add_event(v_in);
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text, v_hint = pg_exception_hint;
    perform tests.reset();
    return v_state || '|' || v_msg || '|' || coalesce(v_hint, '');
  end;
  perform tests.reset();
  return 'no error';
end $$;

select is((select array[app.limit('EVENT_ADD_PER_HOUR'), app.limit('EVENT_ADD_PER_DAY'), app.limit('EVENT_OPEN_UPCOMING_PER_CHAPTER'), app.limit('EVENT_ADD_MAX_DAYS_AHEAD'), app.limit('EVENT_ADD_MAX_DAYS_BACK')]),
  array[5, 15, 100, 548, 1], 'the limits are the configured numbers');

-- ---- per hour: the sixth add is refused, an hour later the window is fresh -------------------------------
select is((select count(*)::int from (select pg_temp.add('u-s08', n) from generate_series(1, 5) n) x), 5, 'five adds in an hour are accepted');
select is(pg_temp.err('u-s08', 6), 'PT409|accounts.errors.rateLimited|rate_limited', 'the sixth in the same hour is rate limited');
select is((select count(*)::int from public.events where created_by = tests.uid('u-s08')), 5, 'and writes nothing');
select tests.set_now('2026-06-01T10:05:00Z');
select is(pg_temp.err('u-s08', 7), 'no error', 'an hour later the same member may add again');
select tests.set_now('2026-06-01T09:00:00Z');

-- ---- per day: 15 in the last 24 hours (rows made directly, to keep the hourly window out of it) -------------
set constraints all immediate;
set constraints all deferred;
alter table public.events disable trigger require_audit;
insert into public.events (id, status, scope, chapter_id, category, title_bg, starts_at, ends_at, organizer_id, created_by, participant_visibility, published_at, open_added, created_at)
select ('f4000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'published', 'chapter', 'c0a00000-0000-4000-8000-000000000001', 'social', 'Daily ' || n,
       '2026-06-20 15:00+00', '2026-06-20 17:00+00', tests.uid('u-s09'), tests.uid('u-s09'), 'organizers', '2026-06-01 06:00+00', true,
       case when n <= 14 then '2026-06-01 06:00+00' else '2026-05-30 06:00+00' end::timestamptz
  from generate_series(1, 15) n;
alter table public.events enable trigger require_audit;
select is(pg_temp.err('u-s09', 1), 'no error', '14 in the last day and one older: the 15th is accepted');
select is(split_part(pg_temp.err('u-s09', 2), '|', 2), 'eventsOpenDb.errors.dailyLimit', 'the 16th in 24 hours is refused with dailyLimit');
select is(split_part(pg_temp.err('u-s06', 3), '|', 1), 'no error', 'another member is not affected by it');

-- ---- upcoming per chapter: 100 -----------------------------------------------------------------------------------
set constraints all immediate;
set constraints all deferred;
alter table public.events disable trigger require_audit;
insert into public.events (id, status, scope, chapter_id, category, title_bg, starts_at, ends_at, organizer_id, created_by, participant_visibility, published_at, open_added, cancelled_at, cancelled_reason)
select ('f4100000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, case when n between 51 and 53 then 'cancelled' else 'published' end, 'chapter', 'c0a00000-0000-4000-8000-000000000001', 'social', 'Full ' || n,
       case when n > 53 then '2026-05-01 15:00+00' else '2026-08-01 15:00+00' end::timestamptz, case when n > 53 then '2026-05-01 17:00+00' else '2026-08-01 17:00+00' end::timestamptz,
       tests.uid('u-s05'), tests.uid('u-s05'), 'organizers', '2026-05-01 06:00+00', true, case when n between 51 and 53 then '2026-05-02 06:00+00'::timestamptz end, case when n between 51 and 53 then 'x' end
  from generate_series(1, 60) n;
alter table public.events enable trigger require_audit;
-- 50 live upcoming, 3 cancelled and 7 past rows must not count; the chapter also holds the adds above
create temp table live as select count(*)::int as n from public.events where chapter_id = 'c0a00000-0000-4000-8000-000000000001' and open_added and status <> 'cancelled' and ends_at >= internal.now();
select ok((select n from live) between 50 and 99, 'cancelled and past events are not part of the upcoming count (' || (select n from live) || ' live)');
set constraints all immediate;
set constraints all deferred;
alter table public.events disable trigger require_audit;
insert into public.events (id, status, scope, chapter_id, category, title_bg, starts_at, ends_at, organizer_id, created_by, participant_visibility, published_at, open_added)
select ('f4200000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'published', 'chapter', 'c0a00000-0000-4000-8000-000000000001', 'social', 'Fill ' || n,
       '2026-08-02 15:00+00', '2026-08-02 17:00+00', tests.uid('u-s05'), tests.uid('u-s05'), 'organizers', '2026-05-01 06:00+00', true
  from generate_series(1, 99 - (select n from live)) n;
alter table public.events enable trigger require_audit;
select is(pg_temp.err('u-s07', 4), 'no error', 'with 99 upcoming the 100th is accepted');
select is(split_part(pg_temp.err('u-member', 5), '|', 2), 'eventsOpenDb.errors.chapterFull', 'the 101st upcoming member-added event of the chapter is refused with chapterFull');
select is(split_part(pg_temp.err('u-p01', 6), '|', 2), 'dbCore.errors.forbidden', 'the chapter cap is the chapter''s own: another chapter''s member is simply refused here');
select finish();
rollback;
