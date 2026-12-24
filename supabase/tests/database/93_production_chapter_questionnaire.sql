-- Beta chapter questionnaire (migrations 20260101930500, 20260101930510): the switch, RLS (own answers only, the
-- system administrator reads all), validation with i18n keys, one row per person per chapter, the review RPCs
-- and the audit rows (field names only, replay by request id).
begin;
select plan(75);
select tests.set_now('2026-06-01T00:00:00Z');

create function pg_temp.call(p text, q text) returns jsonb language sql as $$
  select tests.rows_as(p, 'select ' || q || ' as r') -> 0 -> 'r'
$$;
create function pg_temp.save(p text, input jsonb, req uuid default null) returns jsonb language sql as $$
  select tests.rows_as(p, format('select public.chapter_questionnaire_save(%L::jsonb, %L::uuid) as r', input, req)) -> 0 -> 'r'
$$;
create function pg_temp.fails(p text, input jsonb, key text) returns boolean language sql as $$
  select tests.throws_code(p, format('select public.chapter_questionnaire_save(%L::jsonb)', input), 'PT422', key)
$$;

-- structure and grants
select is((select count(*)::int from pg_class c where c.oid in ('public.chapter_questionnaire_responses'::regclass, 'public.chapter_questionnaire_reviews'::regclass)
            and c.relrowsecurity and c.relforcerowsecurity), 2, 'both tables have enabled and forced RLS');
select is(has_table_privilege('authenticated', 'public.chapter_questionnaire_responses', 'SELECT'), true, 'authenticated can read responses (through RLS)');
select is_empty($$ select p from unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p where has_table_privilege('authenticated', 'public.chapter_questionnaire_responses', p) $$, 'authenticated cannot write responses');
select is_empty($$ select p from unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) p where has_table_privilege('authenticated', 'public.chapter_questionnaire_reviews', p) $$, 'authenticated holds no privilege on reviews');
select is_empty($$ select p from unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) p where has_table_privilege('anon', 'public.chapter_questionnaire_responses', p) $$, 'anon holds no privilege on responses');
select is(has_function_privilege('anon', 'public.chapter_questionnaire_mine()', 'execute'), false, 'anon cannot execute the RPCs');
select is(has_function_privilege('authenticated', 'internal.chapter_questionnaire_on()', 'execute'), false, 'the switch reader is internal');

-- the switch is off by default
select is((select value from internal.settings where key = 'chapter_questionnaire'), 'off', 'the switch row is off by default');
select is(pg_temp.call('u-member', 'public.chapter_questionnaire_mine()') ->> 'enabled', 'false', 'mine reports the switch off');
select ok(tests.throws_code('u-member', 'select public.chapter_questionnaire_save(''{}'')', 'PT409', 'chapterQuestionnaire.errors.disabled'), 'saving is refused while the switch is off');
select ok(tests.throws_code('anon', 'select public.chapter_questionnaire_mine()', '42501'), 'anon cannot read');
select ok(tests.throws_code('x-locked-pending', 'select public.chapter_questionnaire_mine()', 'PT403'), 'a pending account is refused');
select ok(tests.throws_code('u-member', 'select public.chapter_questionnaire_set_enabled(true)', 'PT403'), 'a member cannot flip the switch');
select ok(tests.throws_code('u-officer', 'select public.chapter_questionnaire_overview()', 'PT403'), 'a chapter officer cannot read the overview');
select ok(tests.throws_code('u-national-officer', 'select public.chapter_questionnaire_overview()', 'PT403'), 'a national officer cannot read the overview');

-- the administrator turns it on (audited, replayed by request id)
create temp table audit_mark as select coalesce(max(seq), 0) as seq from public.audit_log;
select is(tests.rows_as('u-admin', $$ select public.chapter_questionnaire_set_enabled(true, 'd1000000-0000-4000-8000-000000000001') as r $$) -> 0 -> 'r', '{"enabled": true}'::jsonb, 'the administrator switches it on');
select is((select value from internal.settings where key = 'chapter_questionnaire'), 'on', 'the setting row now says on');
select is(pg_temp.call('u-admin', 'public.chapter_questionnaire_set_enabled(true)') , '{"enabled": true}'::jsonb, 'switching on again is harmless');
select is(tests.rows_as('u-admin', $$ select public.chapter_questionnaire_set_enabled(true, 'd1000000-0000-4000-8000-000000000001') as r $$) -> 0 -> 'r', '{"enabled": true}'::jsonb, 'a replay by request id returns the same result');
select is((select count(*)::int from public.audit_log l where l.seq > (select seq from audit_mark) and l.action = 'chapter_questionnaire.switched' and l.request_id = 'd1000000-0000-4000-8000-000000000001'), 1, 'one audit row for the request id');

-- mine before answering
select is(tests.keys(pg_temp.call('u-member', 'public.chapter_questionnaire_mine()')), array['answered', 'answers', 'chapter', 'chapterId', 'enabled', 'upcomingEvents'], 'mine has the exact keys');
select is(pg_temp.call('u-member', 'public.chapter_questionnaire_mine()') ->> 'answered', 'false', 'nothing answered yet');
select is(pg_temp.call('u-member', 'public.chapter_questionnaire_mine()') ->> 'chapterId', 'c0a00000-0000-4000-8000-000000000001', 'the member''s chapter');
select is(tests.keys(pg_temp.call('u-member', 'public.chapter_questionnaire_mine()') -> 'chapter'), array['address', 'description', 'foundedYear', 'name', 'schedule', 'venue'], 'the prefill carries what the app knows');
select cmp_ok(jsonb_array_length(pg_temp.call('u-member', 'public.chapter_questionnaire_mine()') -> 'upcomingEvents'), '>', 0, 'the chapter''s upcoming events are listed');
select is((select count(*)::int from jsonb_array_elements(pg_temp.call('u-member', 'public.chapter_questionnaire_mine()') -> 'upcomingEvents') e
            where (e ->> 'id')::uuid in (select id from public.events where chapter_id <> 'c0a00000-0000-4000-8000-000000000001' or status <> 'published' or starts_at < '2026-06-01')), 0, 'only published upcoming events of that chapter');

-- validation
select ok(pg_temp.fails('u-member', jsonb_build_object('meetingPlace', repeat('x', 201)), 'validation.tooLong'), 'a place over 200 characters is refused');
select ok(pg_temp.fails('u-member', '{"contactEmail":"not-an-email"}', 'validation.invalidEmail'), 'a bad email is refused');
select ok(pg_temp.fails('u-member', '{"meetingDay":"someday"}', 'validation.invalid'), 'an unknown day is refused');
select ok(pg_temp.fails('u-member', '{"meetingTime":"25:99"}', 'validation.invalidFormat'), 'a bad time is refused');
select ok(pg_temp.fails('u-member', '{"foundedYear":1800}', 'validation.invalid'), 'a year before 1919 is refused');
select ok(pg_temp.fails('u-member', '{"foundedYear":"2001"}', 'validation.invalid'), 'a year as text is refused');
select ok(pg_temp.fails('u-member', '{"plannedEvents":[{"date":"2026-09-01","place":"Hall"}]}', 'validation.required'), 'a planned event needs a title');
select ok(pg_temp.fails('u-member', '{"plannedEvents":[{"date":"31.02.2026","title":"Camp"}]}', 'validation.invalidDate'), 'a planned event date must be a date');
select ok(pg_temp.fails('u-member', jsonb_build_object('plannedEvents', (select jsonb_agg(jsonb_build_object('title', 'E' || n)) from generate_series(1, 11) n)), 'validation.invalid'), 'more than ten planned events are refused');
select ok(pg_temp.fails('u-member', jsonb_build_object('wrongEventIds', jsonb_build_array((select id from public.events where chapter_id = 'c0a00000-0000-4000-8000-000000000002' and status = 'published' limit 1))), 'validation.invalid'), 'an event of another chapter cannot be picked');
select ok(pg_temp.fails('u-member', '{"wrongEventIds":["nope"]}', 'validation.invalid'), 'a malformed event id is refused');
select ok(tests.throws_code('u-member', $$ select public.chapter_questionnaire_save('{"phone":"+359888000000"}') $$, 'PT422', 'dbCore.errors.invalidInput'), 'an unknown field is refused (no personal phone numbers)');
select ok(tests.throws_code('u-member', $$ select public.chapter_questionnaire_save('[]') $$, 'PT422', 'dbCore.errors.invalidInput'), 'the input must be an object');
select is((select count(*)::int from public.chapter_questionnaire_responses), 0, 'nothing was written by the refused calls');

-- a save, an edit (still one row), a second person, a parent
create temp table ev as select id from public.events where chapter_id = 'c0a00000-0000-4000-8000-000000000001' and status = 'published' and starts_at >= '2026-06-01' order by starts_at limit 1;
create temp table s1 as select pg_temp.save('u-member', jsonb_build_object('meetingDay', 'tuesday', 'meetingTime', '18:30', 'meetingPlace', '  Измислена зала  ', 'meetingAddress', 'ул. Измислена 1',
  'description', 'Кратко описание.', 'foundedYear', 2005, 'contactEmail', 'obitel@example.org',
  'plannedEvents', jsonb_build_array(jsonb_build_object('date', '2026-09-12', 'title', 'Есенен лагер', 'place', 'Измислена хижа'), jsonb_build_object()),
  'wrongEventIds', jsonb_build_array((select id from ev), (select id from ev)), 'eventsNote', 'Часът е друг.', 'generalNote', 'Липсва снимка.', 'mayContact', true),
  'd2000000-0000-4000-8000-000000000001') as r;
select is((select r ->> 'answered' from s1), 'true', 'the first save marks it answered');
select is((select r -> 'answers' ->> 'meetingPlace' from s1), 'Измислена зала', 'text is trimmed');
select is((select jsonb_array_length(r -> 'answers' -> 'plannedEvents') from s1), 1, 'an empty planned row is dropped');
select is((select jsonb_array_length(r -> 'answers' -> 'wrongEventIds') from s1), 1, 'a repeated event id is stored once');
select is((select r -> 'answers' ->> 'foundedYear' from s1), '2005', 'the year is stored');
select is((select count(*)::int from public.audit_log l where l.seq > (select seq from audit_mark) and l.action = 'chapter_questionnaire.saved'), 1, 'one audit row for the save');
select is((select metadata -> 'fields' from public.audit_log l where l.action = 'chapter_questionnaire.saved' order by seq desc limit 1),
  '["contactEmail","description","eventsNote","foundedYear","generalNote","mayContact","meetingAddress","meetingDay","meetingPlace","meetingTime","plannedEvents","wrongEventIds"]'::jsonb, 'the audit row names the fields only');
select is((select position('зала' in l.metadata::text) + position('obitel' in l.metadata::text) + position('зала' in l.summary::text) from public.audit_log l where l.action = 'chapter_questionnaire.saved' order by seq desc limit 1), 0, 'no free text in the audit row');
select is(pg_temp.save('u-member', '{"meetingPlace":"Друга зала"}', 'd2000000-0000-4000-8000-000000000001') -> 'answers' ->> 'meetingPlace', 'Измислена зала', 'a replay by request id writes nothing');
select is(pg_temp.save('u-member', '{"meetingPlace":"Нова зала"}') -> 'answers' ->> 'meetingPlace', 'Нова зала', 'a later save edits the answers');
select is((select count(*)::int from public.chapter_questionnaire_responses where user_id = tests.uid('u-member')), 1, 'still one row for that person and chapter');
select is(pg_temp.save('u-member', '{}') -> 'answers' ->> 'meetingPlace', null, 'saving an empty form clears the answers (every question is optional)');
select is(pg_temp.save('u-officer', '{"meetingPlace":"Втора зала","mayContact":false}') ->> 'answered', 'true', 'a second person of the chapter answers');
select is(pg_temp.save('u-par1', '{"generalNote":"Родител."}') ->> 'answered', 'true', 'a parent of the chapter answers too');
select is(pg_temp.save('x-ch2-chairman', '{"meetingPlace":"Зала на втората обител"}') ->> 'chapterId', 'c0a00000-0000-4000-8000-000000000002', 'a person of another chapter answers for their own');

-- RLS
select is((tests.rows_as('u-member', 'select count(*) as n from public.chapter_questionnaire_responses') -> 0 ->> 'n')::int, 1, 'a member reads only their own response');
select is((tests.rows_as('u-officer', 'select count(*) as n from public.chapter_questionnaire_responses') -> 0 ->> 'n')::int, 1, 'an officer of the same chapter does not read the member''s answers');
select is((tests.rows_as('u-national-officer', 'select count(*) as n from public.chapter_questionnaire_responses') -> 0 ->> 'n')::int, 0, 'a national officer reads none');
select is((tests.rows_as('u-admin', 'select count(*) as n from public.chapter_questionnaire_responses') -> 0 ->> 'n')::int, 4, 'the system administrator reads all');
select ok(tests.throws_code('u-member', $$ update public.chapter_questionnaire_responses set general_note = 'x' $$, '42501'), 'a member cannot update directly');
select ok(tests.throws_code('u-admin', $$ delete from public.chapter_questionnaire_responses $$, '42501'), 'not even the administrator writes directly');

-- the review RPCs
select is((select jsonb_array_length(pg_temp.call('u-admin', 'public.chapter_questionnaire_overview()') -> 'items') >= 5), true, 'the overview lists every chapter');
select is((select i ->> 'answerCount' from jsonb_array_elements(pg_temp.call('u-admin', 'public.chapter_questionnaire_overview()') -> 'items') i where i ->> 'chapterId' = 'c0a00000-0000-4000-8000-000000000001'), '3', 'the first chapter has three answers');
select is((select i ->> 'needsReview' from jsonb_array_elements(pg_temp.call('u-admin', 'public.chapter_questionnaire_overview()') -> 'items') i where i ->> 'chapterId' = 'c0a00000-0000-4000-8000-000000000001'), 'true', 'unreviewed answers need review');
select is(jsonb_array_length(pg_temp.call('u-admin', $$ public.chapter_questionnaire_review_get('c0a00000-0000-4000-8000-000000000001') $$) -> 'answers'), 3, 'the review shows every answer of the chapter');
select is(tests.keys(pg_temp.call('u-admin', $$ public.chapter_questionnaire_review_get('c0a00000-0000-4000-8000-000000000001') $$)), array['answers', 'chapter', 'chapterId', 'reviewedAt', 'upcomingEvents'], 'the review has the exact keys');
select is(tests.keys(pg_temp.call('u-admin', $$ public.chapter_questionnaire_review_get('c0a00000-0000-4000-8000-000000000001') $$) -> 'answers' -> 0), array['answers', 'memberType', 'respondent'], 'an answer carries the respondent''s name and type, never an email or a phone');
select ok(tests.throws_code('u-officer', $$ select public.chapter_questionnaire_review_get('c0a00000-0000-4000-8000-000000000001') $$, 'PT403'), 'only the administrator opens a review');
select ok(tests.throws_code('u-admin', $$ select public.chapter_questionnaire_review_get('c0a00000-0000-4000-8000-0000000000ff') $$, 'PT404'), 'an unknown chapter is not found');
select is(tests.rows_as('u-admin', $$ select public.chapter_questionnaire_mark_reviewed('c0a00000-0000-4000-8000-000000000001') as r $$) -> 0 -> 'r' ->> 'chapterId', 'c0a00000-0000-4000-8000-000000000001', 'the administrator marks the chapter reviewed');
select is((select i ->> 'needsReview' from jsonb_array_elements(pg_temp.call('u-admin', 'public.chapter_questionnaire_overview()') -> 'items') i where i ->> 'chapterId' = 'c0a00000-0000-4000-8000-000000000001'), 'false', 'a reviewed chapter no longer needs review');
select tests.set_now('2026-06-02T00:00:00Z');
select pg_temp.save('u-member', '{"generalNote":"Нов отговор."}');
select is((select i ->> 'needsReview' from jsonb_array_elements(pg_temp.call('u-admin', 'public.chapter_questionnaire_overview()') -> 'items') i where i ->> 'chapterId' = 'c0a00000-0000-4000-8000-000000000001'), 'true', 'a new answer after the review needs review again');
select is(pg_temp.call('u-admin', $$ public.chapter_questionnaire_mark_reviewed('c0a00000-0000-4000-8000-000000000001', false) $$) ->> 'reviewedAt', null, 'the mark can be removed');
select ok(tests.throws_code('u-member', $$ select public.chapter_questionnaire_mark_reviewed('c0a00000-0000-4000-8000-000000000001') $$, 'PT403'), 'a member cannot mark a chapter reviewed');
select is((select count(*)::int from public.audit_log l where l.seq > (select seq from audit_mark) and l.action = 'chapter_questionnaire.reviewed'), 2, 'each review change is audited');

select * from finish();
rollback;
