-- M2i.1: the creator clauses of update_event and cancel_event, and the managers' rights, which stay exactly as they were.
begin;
select plan(30);
select tests.set_now('2026-06-01T09:00:00Z');

create function pg_temp.inp(over jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object(
    'translations', jsonb_build_object('bg', jsonb_build_object('title', 'Събитие на брат', 'summary', '', 'description', '')),
    'scope', 'chapter', 'chapterId', 'c0a00000-0000-4000-8000-000000000001', 'category', 'social',
    'startsAt', '2026-07-01T15:00:00.000Z', 'endsAt', '2026-07-01T17:00:00.000Z',
    'location', jsonb_build_object('name', jsonb_build_object('en', '', 'bg', 'Зала'), 'address', jsonb_build_object('en', '', 'bg', ''), 'online', false, 'url', null),
    'capacity', null, 'registrationDeadline', null, 'participantVisibility', 'organizers') || over
$$;
create function pg_temp.add(p text, over jsonb default '{}') returns text language sql as $$
  select tests.rows_as(p, format('select public.add_event(%L::jsonb) as e', pg_temp.inp(over))) -> 0 -> 'e' ->> 'id'
$$;
create function pg_temp.upd(p text, id text, over jsonb default '{}') returns jsonb language sql as $$
  select tests.rows_as(p, format('select public.update_event(%L, %L::jsonb) as e', id, pg_temp.inp(over))) -> 0 -> 'e'
$$;

create temp table ev as select pg_temp.add('u-member') as a, pg_temp.add('u-s05') as b, pg_temp.add('u-s07') as c;
-- an event the staff created and published (both languages)
create temp table staff as
  select tests.rows_as('u-s12', format('select public.create_event(%L::jsonb, true) as e', pg_temp.inp(jsonb_build_object(
    'translations', jsonb_build_object('en', jsonb_build_object('title', 'Staff event', 'summary', 's', 'description', 'd'),
                                       'bg', jsonb_build_object('title', 'Събитие на екипа', 'summary', 'с', 'description', 'о')),
    'location', jsonb_build_object('name', jsonb_build_object('en', 'Hall', 'bg', 'Зала'), 'address', jsonb_build_object('en', '', 'bg', ''), 'online', false, 'url', null))))) -> 0 -> 'e' ->> 'id' as id;

-- ---- the creator --------------------------------------------------------------------------------------
select is(pg_temp.upd('u-member', (select a from ev), '{"translations":{"bg":{"title":"Променено от автора","summary":"","description":""}}}') #>> '{translations,bg,title}', 'Променено от автора', 'the creator edits their own event (one language is enough)');
select is((select revision from public.events where id = (select a::uuid from ev)), 2, 'the edit moved the revision');
select ok(tests.throws_code('u-s05', format('select public.update_event(%L, %L::jsonb)', (select a from ev), pg_temp.inp()), 'PT403'), 'another member cannot edit it');
select ok(tests.throws_code('u-member', format('select public.update_event(%L, %L::jsonb)', (select b from ev), pg_temp.inp()), 'PT403'), 'the creator cannot edit another member''s event');
select ok(tests.throws_code('u-member', format('select public.update_event(%L, %L::jsonb)', (select id from staff), pg_temp.inp()), 'PT403'), 'a member cannot edit a staff-created event');
select ok(tests.throws_code('u-member', format('select public.update_event(%L, %L::jsonb)', (select a from ev), pg_temp.inp('{"chapterId":"c0a00000-0000-4000-8000-000000000002"}')), 'PT403'), 'the creator cannot move it to another chapter');
select ok(tests.throws_code('u-member', format('select public.update_event(%L, %L::jsonb)', (select a from ev), pg_temp.inp('{"scope":"national","chapterId":null}')), 'PT403'), 'the creator cannot make it national');
select is(pg_temp.upd('u-member', (select a from ev), '{"participantVisibility":"members","obligatoryDay":"comfort"}') ->> 'participantVisibility', 'organizers', 'the creator cannot open the participant list');
select is((select obligatory_day from public.events where id = (select a::uuid from ev)), null, 'the creator cannot set the obligatory-day tag');
select is((select created_by::text || '|' || organizer_id::text || '|' || status || '|' || open_added::text from public.events where id = (select a::uuid from ev)),
  tests.uid('u-member') || '|' || tests.uid('u-member') || '|published|true', 'the edit left creator, organizer, status and flag alone');
select ok(tests.throws_code('u-member', format('select public.cancel_event(%L, %L)', (select a from ev), ''), 'PT422'), 'cancelling needs a reason');
select ok(tests.throws_code('u-member', format('select public.cancel_event(%L, %L)', (select b from ev), 'not mine'), 'PT403'), 'the creator cannot cancel another member''s event');
select ok(tests.throws_code('u-member', format('select public.cancel_event(%L, %L)', (select id from staff), 'not mine'), 'PT403'), 'a member cannot cancel a staff-created event');

-- a creator who lost event.add (here: became a senior with no office) can no longer edit or cancel
update public.members set member_type = 'senior' where user_id = tests.uid('u-s07');
select ok(tests.throws_code('u-s07', format('select public.update_event(%L, %L::jsonb)', (select c from ev), pg_temp.inp()), 'PT403'), 'a creator who lost event.add cannot edit');
select ok(tests.throws_code('u-s07', format('select public.cancel_event(%L, %L)', (select c from ev), 'gone'), 'PT403'), 'a creator who lost event.add cannot cancel');

-- ---- the managers (unchanged) ------------------------------------------------------------------------
select is(pg_temp.upd('u-s01', (select b from ev), '{"translations":{"bg":{"title":"Поправено от Главния съветник","summary":"","description":""}}}') #>> '{translations,bg,title}', 'Поправено от Главния съветник', 'the Master Councillor edits a member-added event');
select ok(tests.throws_code('u-s01', format('select public.cancel_event(%L, %L)', (select b from ev), 'no'), 'PT403'), 'the Master Councillor cannot cancel it');
select ok(tests.throws_code('u-officer', format('select public.update_event(%L, %L::jsonb)', (select b from ev), pg_temp.inp()), 'PT403'), 'the Secretary cannot edit it');
select ok(tests.throws_code('u-officer', format('select public.cancel_event(%L, %L)', (select b from ev), 'no'), 'PT403'), 'the Secretary cannot cancel it');
select ok(tests.throws_code('u-p01', format('select public.update_event(%L, %L::jsonb)', (select b from ev), pg_temp.inp()), 'PT404'), 'a manager of another chapter does not even see it');
select is(tests.rows_as('u-s12', format('select public.cancel_event(%L, %L) as e', (select b from ev), 'Duplicate of another event')) -> 0 -> 'e' ->> 'status', 'cancelled', 'the Chairman cancels any event');
select is(tests.rows_as('u-member', format('select public.cancel_event(%L, %L) as e', (select a from ev), 'Plans changed')) -> 0 -> 'e' ->> 'status', 'cancelled', 'the creator cancels their own event');
select ok(tests.throws_code('u-member', format('select public.cancel_event(%L, %L)', (select a from ev), 'twice'), 'PT409'), 'a cancelled event cannot be cancelled again');
select ok(tests.throws_code('u-member', format('select public.update_event(%L, %L::jsonb)', (select a from ev), pg_temp.inp()), 'PT409'), 'a cancelled event cannot be edited');

-- staff events keep the readiness rule; the managers' own rights are as before
select ok(tests.throws_code('u-s01', format('select public.update_event(%L, %L::jsonb)', (select id from staff), pg_temp.inp()), 'PT422', 'eventsDb.errors.notReady'), 'a staff-created published event still needs both languages');
select is(pg_temp.upd('u-s01', (select id from staff), jsonb_build_object('translations', jsonb_build_object('en', jsonb_build_object('title', 'Staff event 2', 'summary', 's', 'description', 'd'),
    'bg', jsonb_build_object('title', 'Събитие на екипа 2', 'summary', 'с', 'description', 'о')),
  'location', jsonb_build_object('name', jsonb_build_object('en', 'Hall', 'bg', 'Зала'), 'address', jsonb_build_object('en', '', 'bg', ''), 'online', false, 'url', null))) #>> '{translations,en,title}', 'Staff event 2', 'the Master Councillor still edits a staff-created event');
select is(pg_temp.upd('u-s01', (select id from staff), jsonb_build_object('participantVisibility', 'members', 'translations', jsonb_build_object('en', jsonb_build_object('title', 'Staff event 2', 'summary', 's', 'description', 'd'),
    'bg', jsonb_build_object('title', 'Събитие на екипа 2', 'summary', 'с', 'description', 'о')),
  'location', jsonb_build_object('name', jsonb_build_object('en', 'Hall', 'bg', 'Зала'), 'address', jsonb_build_object('en', '', 'bg', ''), 'online', false, 'url', null))) ->> 'participantVisibility', 'members', 'a manager still changes the participant-list setting');
select ok(tests.throws_code('u-s01', format('select public.cancel_event(%L, %L)', (select id from staff), 'no'), 'PT403'), 'the Master Councillor still cannot cancel a staff event');
select is(tests.rows_as('u-s12', format('select public.cancel_event(%L, %L) as e', (select id from staff), 'Called off')) -> 0 -> 'e' ->> 'status', 'cancelled', 'the Chairman still cancels a staff event');
select ok(tests.throws_code('u-member', format('select public.cancel_event(%L, %L)', (select b from ev), 'again'), 'PT403'), 'a non-manager is refused on a cancelled event with the permission error');
select finish();
rollback;
