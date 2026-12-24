-- M2i.1: my_event_prompts, the query behind the home card: who sees which placeholders, and that it empties after one fill.
begin;
select plan(18);
select tests.set_now('2026-06-01T09:00:00Z');

create function pg_temp.ph(n int) returns text language sql as $$ select 'f3000000-0000-4000-8000-' || lpad(n::text, 12, '0') $$;
create function pg_temp.prompts(p text) returns jsonb language sql as $$
  select tests.rows_as(p, 'select public.my_event_prompts() as r') -> 0 -> 'r'
$$;
create function pg_temp.ids(j jsonb) returns text[] language sql as $$
  select coalesce(array_agg(i ->> 'eventId' order by ord), '{}') from jsonb_array_elements(j -> 'items') with ordinality t(i, ord)
$$;

-- 1-3 upcoming placeholders of ch-1 (inserted out of order), 4 past, 5 ch-2, 6 national, 7 a published event that is no placeholder
alter table public.events disable trigger require_audit;
insert into public.events (id, status, scope, chapter_id, category, title_bg, starts_at, ends_at, organizer_id, created_by, participant_visibility, published_at, needs_details)
select pg_temp.ph(n)::uuid, 'published', case when n = 6 then 'national' else 'chapter' end,
       case when n = 6 then null when n = 5 then 'c0a00000-0000-4000-8000-000000000002'::uuid else 'c0a00000-0000-4000-8000-000000000001'::uuid end,
       'meeting', '[ЗА ПОПЪЛВАНЕ] ' || n,
       case n when 1 then '2026-09-03 15:00+00' when 2 then '2026-08-03 15:00+00' when 3 then '2026-10-03 15:00+00' when 4 then '2026-05-01 15:00+00' else '2026-08-10 15:00+00' end::timestamptz,
       case n when 1 then '2026-09-03 18:00+00' when 2 then '2026-08-03 18:00+00' when 3 then '2026-10-03 18:00+00' when 4 then '2026-05-01 18:00+00' else '2026-08-10 18:00+00' end::timestamptz,
       tests.uid('u-s01'), tests.uid('u-s01'), 'members', '2026-04-01 10:00+00', n <> 7
  from generate_series(1, 7) n;
alter table public.events enable trigger require_audit;

select is(pg_temp.ids(pg_temp.prompts('u-s01')), array[pg_temp.ph(2), pg_temp.ph(1), pg_temp.ph(3)], 'the Master Councillor sees the chapter''s upcoming placeholders in date order');
select is(pg_temp.prompts('u-s01') ->> 'total', '3', 'with the true total');
select is(pg_temp.ids(pg_temp.prompts('u-officer')), array[pg_temp.ph(2), pg_temp.ph(1), pg_temp.ph(3)], 'the Secretary sees the same');
select is(pg_temp.ids(pg_temp.prompts('u-s12')), array[pg_temp.ph(2), pg_temp.ph(1), pg_temp.ph(3)], 'the Chairman sees the same');
select is(pg_temp.ids(pg_temp.prompts('u-p03')), array[pg_temp.ph(5)], 'an officer of another chapter sees only that chapter''s placeholder');
select is((select tests.keys(pg_temp.prompts('u-s01') -> 'items' -> 0)), array['chapterId', 'eventId', 'revision', 'scope', 'startsAt', 'titleBg', 'titleEn'], 'an item holds exactly the documented keys');
select is(pg_temp.prompts('u-member'), '{"total":0,"items":[]}'::jsonb, 'an ordinary member sees none');
select is(pg_temp.prompts('u-parent'), '{"total":0,"items":[]}'::jsonb, 'a parent sees none');
select is(pg_temp.prompts('u-s02'), '{"total":0,"items":[]}'::jsonb, 'the Senior Councillor sees none');
select is(pg_temp.prompts('x-locked-suspended'), '{"total":0,"items":[]}'::jsonb, 'a suspended officer gets an empty list, not an error');
select ok(tests.throws_code('anon', 'select public.my_event_prompts()', '42501'), 'anon cannot call it');
select ok(pg_temp.ph(4) <> all (pg_temp.ids(pg_temp.prompts('u-s01'))), 'a past placeholder is not listed');
select ok(pg_temp.ph(6) <> all (pg_temp.ids(pg_temp.prompts('u-officer'))), 'a chapter officer does not see the national placeholder');
select ok(pg_temp.ph(6) = any (pg_temp.ids(pg_temp.prompts('x-nat-officer'))), 'a national holder sees the national placeholder');

-- one fill empties the card for everyone else
select tests.rows_as('u-officer', format('select public.fill_event_details(%L, %L::jsonb, 1)', pg_temp.ph(1), jsonb_build_object(
  'translations', jsonb_build_object('bg', jsonb_build_object('title', 'Попълнено', 'summary', '', 'description', '')), 'category', 'social',
  'startsAt', '2026-09-03T15:00:00.000Z', 'endsAt', '2026-09-03T17:00:00.000Z',
  'location', jsonb_build_object('name', jsonb_build_object('en', '', 'bg', 'Зала'), 'address', jsonb_build_object('en', '', 'bg', ''), 'online', false, 'url', null))));
select is(pg_temp.ids(pg_temp.prompts('u-s12')), array[pg_temp.ph(2), pg_temp.ph(3)], 'after the Secretary saved, the Chairman is no longer asked about it');
select tests.rows_as('u-s12', format('select public.dismiss_event_placeholder(%L, %L, 1)', pg_temp.ph(2), 'Does not exist'));
select is(pg_temp.ids(pg_temp.prompts('u-s01')), array[pg_temp.ph(3)], 'a dismissed placeholder disappears too');

-- the list is capped at 50 and the total is the true count
insert into public.events (id, status, scope, chapter_id, category, title_bg, starts_at, ends_at, organizer_id, created_by, participant_visibility, published_at, needs_details)
select ('f3100000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'published', 'chapter', 'c0a00000-0000-4000-8000-000000000001', 'meeting', 'Bulk ' || n,
       '2027-01-01 15:00+00'::timestamptz + n * interval '1 hour', '2027-01-01 16:00+00'::timestamptz + n * interval '1 hour', tests.uid('u-s01'), tests.uid('u-s01'), 'members', '2026-04-01 10:00+00', true
  from generate_series(1, 54) n;
select is(pg_temp.prompts('u-s01') ->> 'total', '55', 'the total is the true count');
select is(jsonb_array_length(pg_temp.prompts('u-s01') -> 'items'), 50, 'the list holds at most 50');
select finish();
rollback;
