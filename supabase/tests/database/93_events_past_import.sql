-- Past events with photos (migration 20260101930300): service_event_import, event_photos RLS, the new event_json keys.
-- Create, idempotent re-run, update, Sofia times (winter, summer, multi-day), month precision, restricted rows, photo
-- replacement, one audit row per changed event, refusals, and who reads the photo rows and files.
begin;
select plan(52);
select tests.set_now('2026-12-23 09:00:00+00');

create function pg_temp.err(q text) returns text language plpgsql as $$
declare v_state text; v_msg text;
begin
  perform tests.as_service();
  begin
    execute q;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    perform tests.reset();
    return v_state || '|' || v_msg;
  end;
  perform tests.reset();
  return 'no error';
end $$;
create function pg_temp.imp(p jsonb, actor text default 'u-admin') returns jsonb language sql as $$
  select tests.rows_as('service', format('select public.service_event_import(%L::jsonb, %L::uuid) as r', p, tests.uid(actor))) -> 0 -> 'r'
$$;
create function pg_temp.payload(events jsonb) returns jsonb language sql as $$
  select jsonb_build_object('organizerId', tests.uid('u-officer'), 'events', events)
$$;
create function pg_temp.ev(n int, over jsonb default '{}', photos int default 0) returns jsonb language sql as $$
  select jsonb_build_object('id', ('f1000000-0000-4000-8000-00000000000' || n)::text, 'importKey', 'past-' || n, 'scope', 'national', 'category', 'social',
    'titleBg', 'Минало събитие ' || n, 'summaryEn', 'Summary ' || n, 'startsOn', '2021-12-15', 'datePrecision', 'exact',
    'locationBg', 'Измислена зала', 'cityBg', 'Измислен град',
    'photos', coalesce((select jsonb_agg(jsonb_build_object('path', 'events/f1000000-0000-4000-8000-00000000000' || n || '/' || p || '.jpg', 'position', p) order by p)
                          from generate_series(1, photos) p), '[]'::jsonb)) || over
$$;

alter table public.registry_chapter_codes disable trigger require_audit;
insert into public.registry_chapter_codes (code, chapter_id) values ('066033', 'c0a00000-0000-4000-8000-000000000001'), ('066034', 'c0a00000-0000-4000-8000-000000000002')
  on conflict (code) do nothing;
create temp table audit_mark as select coalesce(max(seq), 0) as seq from public.audit_log;
create temp table notif_before as select (select count(*) from public.notifications) as n, (select count(*) from public.rsvps) as r;

-- schema
select has_column('public', 'events', 'import_key', 'events.import_key exists');
select col_default_is('public', 'events', 'date_precision', 'exact', 'date_precision defaults to exact');
select is((select count(*)::int from pg_class c where c.oid = 'public.event_photos'::regclass and c.relrowsecurity and c.relforcerowsecurity), 1, 'event_photos has enabled and forced RLS');
select is(has_table_privilege('authenticated', 'public.event_photos', 'SELECT'), true, 'authenticated can read event_photos');
select is_empty($$ select p from unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p where has_table_privilege('authenticated', 'public.event_photos', p) $$, 'authenticated cannot write event_photos');
select is_empty($$ select p from unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) p where has_table_privilege('anon', 'public.event_photos', p) $$, 'anon holds no privilege on event_photos');
select is(has_function_privilege('authenticated', 'public.service_event_import(jsonb, uuid, uuid)', 'execute'), false, 'authenticated cannot execute service_event_import');
select is(has_function_privilege('service_role', 'public.service_event_import(jsonb, uuid, uuid)', 'execute'), true, 'service_role can execute service_event_import');
select is((select 'event.imported' = any (allowed_actions) from internal.require_audit_registry where table_name = 'public.events'::regclass), true, 'the events guard accepts event.imported');
select is((select 'event.created' = any (allowed_actions) from internal.require_audit_registry where table_name = 'public.events'::regclass), true, 'and keeps the earlier actions');

-- create: a national event with a month-precision date and no time, a chapter event with photos and a time, a restricted one
create temp table imp1 as select pg_temp.imp(pg_temp.payload(jsonb_build_array(
  pg_temp.ev(1, '{"datePrecision":"month"}'),
  pg_temp.ev(2, '{"scope":"chapter","chapterCode":"066033","startsOn":"2022-07-10","startTime":"20:30","category":"service"}', 3),
  pg_temp.ev(3, '{"startsOn":"2023-03-04","endsOn":"2023-03-06","restricted":true}', 1)))) as r;
select is((select r from imp1), '{"created":3,"updated":0,"unchanged":0}'::jsonb, 'three events are created');
select is((select status || '|' || (published_at is not null)::text from public.events where import_key = 'past-1'), 'published|true', 'an imported event is published with a publication time');
select is((select starts_at from public.events where import_key = 'past-1'), '2021-12-15 16:00:00+00'::timestamptz, 'the default start is 18:00 Sofia (winter, UTC+2)');
select is((select ends_at - starts_at from public.events where import_key = 'past-1'), interval '3 hours', 'the default length is three hours');
select is((select starts_at from public.events where import_key = 'past-2'), '2022-07-10 17:30:00+00'::timestamptz, '20:30 Sofia in summer is 17:30 UTC');
select is((select ends_at from public.events where import_key = 'past-3'), '2023-03-06 19:00:00+00'::timestamptz, 'a multi-day event ends on its last day, three hours after the start time');
select is((select date_precision from public.events where import_key = 'past-1'), 'month', 'month precision is stored');
select is((select scope || '|' || chapter_id::text from public.events where import_key = 'past-2'), 'chapter|c0a00000-0000-4000-8000-000000000001', 'the chapter code resolves');
select is((select organizer_id::text || '|' || created_by::text from public.events where import_key = 'past-1'), tests.uid('u-officer')::text || '|' || tests.uid('u-officer')::text, 'organizer and creator are the chosen member');
select is((select participant_visibility || '|' || summary_en from public.events where import_key = 'past-3'), 'organizers|', 'a restricted event has organizer-only participants and no summary');
select is((select translation_status_en || '|' || translation_status_bg from public.events where import_key = 'past-1'), 'needs_review|reviewed', 'translation status follows the text present');
select is((select count(*)::int from public.event_photos where event_id = 'f1000000-0000-4000-8000-000000000002'), 3, 'three photo rows exist');
select is((select count(*)::int from public.audit_log l where l.seq > (select seq from audit_mark) and l.action = 'event.imported'), 3, 'one audit row per created event');
select is((select count(*)::int from public.notifications) + (select count(*)::int from public.rsvps), (select (n + r)::int from notif_before), 'no notification and no reply is created');

-- idempotent
create temp table imp2 as select pg_temp.imp(pg_temp.payload(jsonb_build_array(
  pg_temp.ev(1, '{"datePrecision":"month"}'),
  pg_temp.ev(2, '{"scope":"chapter","chapterCode":"066033","startsOn":"2022-07-10","startTime":"20:30","category":"service"}', 3),
  pg_temp.ev(3, '{"startsOn":"2023-03-04","endsOn":"2023-03-06","restricted":true}', 1)))) as r;
select is((select r from imp2), '{"created":0,"updated":0,"unchanged":3}'::jsonb, 'a re-run is all unchanged');
select is((select count(*)::int from public.audit_log l where l.seq > (select seq from audit_mark) and l.action = 'event.imported'), 3, 'an unchanged run writes no audit row');
select is((select count(*)::int from public.events where import_key like 'past-%'), 3, 'no duplicate event');

-- update: changed title, fewer photos
create temp table imp3 as select pg_temp.imp(pg_temp.payload(jsonb_build_array(
  pg_temp.ev(1, '{"datePrecision":"month","titleBg":"Променено заглавие"}'),
  pg_temp.ev(2, '{"scope":"chapter","chapterCode":"066033","startsOn":"2022-07-10","startTime":"20:30","category":"service"}', 1)))) as r;
select is((select r from imp3), '{"created":0,"updated":2,"unchanged":0}'::jsonb, 'a changed title and a changed photo set update');
select is((select title_bg from public.events where import_key = 'past-1'), 'Променено заглавие', 'the title changed');
select is((select count(*)::int from public.event_photos where event_id = 'f1000000-0000-4000-8000-000000000002'), 1, 'photos that left the list are removed');

-- reads: u-member (ch-1) sees the chapter event photos and the national ones; the ch-2 chairman does not see the ch-1 photo
create temp table imp4 as select pg_temp.imp(pg_temp.payload(jsonb_build_array(
  pg_temp.ev(4, '{"scope":"chapter","chapterCode":"066034","startsOn":"2024-05-01"}', 2)))) as r;
select is((select r from imp4), '{"created":1,"updated":0,"unchanged":0}'::jsonb, 'a ch-2 event with two photos is created');
select is((tests.rows_as('u-member', $$ select count(*)::int as c from public.event_photos where event_id in ('f1000000-0000-4000-8000-000000000002', 'f1000000-0000-4000-8000-000000000003') $$) -> 0 ->> 'c')::int, 2,
  'a ch-1 member reads the photo rows of a ch-1 event and of a national event');
select is((tests.rows_as('u-member', $$ select count(*)::int as c from public.event_photos where event_id = 'f1000000-0000-4000-8000-000000000004' $$) -> 0 ->> 'c')::int, 0, 'a ch-1 member reads no photo row of a ch-2 event');
select is((tests.rows_as('x-ch2-chairman', $$ select count(*)::int as c from public.event_photos where event_id = 'f1000000-0000-4000-8000-000000000002' $$) -> 0 ->> 'c')::int, 0, 'the ch-2 chairman reads no photo row of a ch-1 event');
select is((tests.rows_as('u-member', $$ select app.event_image_can_read('events/f1000000-0000-4000-8000-000000000002/1.jpg') as r $$) -> 0 ->> 'r'), 'true', 'the file of a visible event is readable');
select is((tests.rows_as('u-member', $$ select app.event_image_can_read('events/f1000000-0000-4000-8000-000000000004/1.jpg') as r $$) -> 0 ->> 'r'), 'false', 'the file of an event in another chapter is not');
select ok(tests.throws_code('anon', 'select 1 from public.event_photos', '42501'), 'anon cannot read event_photos');
select ok(tests.throws_code('u-member', $$ insert into public.event_photos (event_id, path, position) values ('f1000000-0000-4000-8000-000000000002', 'events/f1000000-0000-4000-8000-000000000002/9.jpg', 9) $$, '42501'), 'a member cannot insert a photo row');

-- the read DTO: get_event has the gallery, list_events only the cover plus the count
select is((tests.rows_as('u-member', $$ select public.get_event('f1000000-0000-4000-8000-000000000002') as e $$) -> 0 -> 'e' ->> 'datePrecision') || '|' ||
          (tests.rows_as('u-member', $$ select public.get_event('f1000000-0000-4000-8000-000000000001') as e $$) -> 0 -> 'e' ->> 'datePrecision'), 'exact|month', 'get_event returns datePrecision');
select is((tests.rows_as('u-member', $$ select jsonb_array_length(public.get_event('f1000000-0000-4000-8000-000000000002') -> 'photos') as c $$) -> 0 ->> 'c')::int, 1, 'get_event returns the gallery');
select is((tests.rows_as('u-member', $$ select (i -> 'photoCount') as c from jsonb_array_elements(public.list_events('{"when":"past","limit":100}') -> 'items') i where i ->> 'id' = 'f1000000-0000-4000-8000-000000000003' $$) -> 0 ->> 'c')::int, 1, 'list_events returns photoCount');

-- editing a month-precision event through update_event: a changed date makes it exact, a changed title does not
create function pg_temp.edit(p_key text, over jsonb) returns jsonb language sql as $$
  select jsonb_build_object(
    'translations', jsonb_build_object(
      'en', jsonb_build_object('title', 'Edited past event', 'summary', 'A summary.', 'description', 'A description.'),
      'bg', jsonb_build_object('title', e.title_bg, 'summary', 'Резюме.', 'description', 'Описание.')),
    'scope', 'national', 'chapterId', null, 'category', e.category,
    'startsAt', e.starts_at, 'endsAt', e.ends_at,
    'location', jsonb_build_object('name', jsonb_build_object('en', 'Hall', 'bg', e.location_name_bg), 'address', jsonb_build_object('en', '', 'bg', e.address_bg), 'online', false, 'url', null),
    'capacity', null, 'registrationDeadline', null, 'participantVisibility', e.participant_visibility) || over
  from public.events e where e.import_key = p_key
$$;
create temp table imp5 as select pg_temp.imp(pg_temp.payload(jsonb_build_array(
  pg_temp.ev(6, '{"datePrecision":"month"}'), pg_temp.ev(1, '{"datePrecision":"month","titleBg":"Променено заглавие"}')))) as r;
create temp table upd_title as select tests.rows_as('u-admin', format('select public.update_event(%L, %L::jsonb) as e', 'f1000000-0000-4000-8000-000000000006', pg_temp.edit('past-6', '{}'))) as r;
select is((select date_precision from public.events where import_key = 'past-6'), 'month', 'a title-only edit keeps month precision');
create temp table upd_date as select tests.rows_as('u-admin', format('select public.update_event(%L, %L::jsonb) as e', 'f1000000-0000-4000-8000-000000000001',
  pg_temp.edit('past-1', jsonb_build_object('startsAt', timestamptz '2021-12-20 16:00:00+00', 'endsAt', timestamptz '2021-12-20 19:00:00+00')))) as r;
select is((select date_precision from public.events where import_key = 'past-1'), 'exact', 'a changed start date makes a month event exact');
select is((select count(*)::int from public.audit_log where entity_type = 'event' and entity_id = 'f1000000-0000-4000-8000-000000000001' and action = 'event.updated'), 1, 'the edit writes its usual audit row');

-- the cover: events.image_path is the first photo, kept on a re-run, cleared when the photos go
select is((select image_path from public.events where import_key = 'past-2'), 'events/f1000000-0000-4000-8000-000000000002/1.jpg', 'image_path is the first photo');
select is((select image_path from public.events where import_key = 'past-1'), null, 'an event without photos has no image_path');
create temp table imp6 as select pg_temp.imp(pg_temp.payload(jsonb_build_array(
  pg_temp.ev(3, '{"startsOn":"2023-03-04","endsOn":"2023-03-06","restricted":true}', 0)))) as r;
select is((select r from imp6) || jsonb_build_object('cover', (select image_path from public.events where import_key = 'past-3')),
  '{"created":0,"updated":1,"unchanged":0,"cover":null}'::jsonb, 'removing every photo clears image_path');

-- refusals
select is(pg_temp.err(format('select public.service_event_import(%L::jsonb, %L::uuid)', pg_temp.payload(jsonb_build_array(pg_temp.ev(5, '{"scope":"chapter","chapterCode":"099999"}'))), tests.uid('u-admin'))),
  'PT422|dbCore.errors.invalidInput', 'an unknown chapter code is refused');
select is(pg_temp.err(format('select public.service_event_import(%L::jsonb, %L::uuid)', pg_temp.payload(jsonb_build_array(pg_temp.ev(5, '{"endsOn":"2021-12-01"}'))), tests.uid('u-admin'))),
  'PT422|dbCore.errors.invalidInput', 'an end date before the start date is refused');
select is(pg_temp.err(format('select public.service_event_import(%L::jsonb, %L::uuid)', pg_temp.payload(jsonb_build_array(pg_temp.ev(5))), tests.uid('u-officer'))),
  'PT403|dbCore.errors.forbidden', 'a chapter secretary as actor is refused');
select is(pg_temp.err(format('select public.service_event_import(%L::jsonb, %L::uuid)', jsonb_build_object('organizerId', gen_random_uuid(), 'events', jsonb_build_array(pg_temp.ev(5))), tests.uid('u-admin'))),
  'PT422|dbCore.errors.invalidInput', 'an unknown organizer is refused');
select is((select count(*)::int from public.events where import_key = 'past-5'), 0, 'no refused event is stored');

select * from finish();
rollback;
