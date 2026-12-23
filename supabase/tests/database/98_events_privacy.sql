-- M2i.1: a member-added event shows its creator to the creator and the managers only; becoming the creator unlocks nothing else;
-- nothing the add writes (audit, notification) holds the title or a name; the audit chain stays clean.
begin;
select plan(24);
select tests.set_now('2026-06-01T09:00:00Z');

create function pg_temp.inp(over jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object(
    'translations', jsonb_build_object('bg', jsonb_build_object('title', 'Тайно заглавие на брат', 'summary', '', 'description', '')),
    'scope', 'chapter', 'chapterId', 'c0a00000-0000-4000-8000-000000000001', 'category', 'social',
    'startsAt', '2026-07-01T15:00:00.000Z', 'endsAt', '2026-07-01T17:00:00.000Z',
    'location', jsonb_build_object('name', jsonb_build_object('en', '', 'bg', 'Зала'), 'address', jsonb_build_object('en', '', 'bg', ''), 'online', false, 'url', null),
    'capacity', null, 'registrationDeadline', null, 'participantVisibility', 'organizers') || over
$$;
create function pg_temp.get(p text, id text) returns jsonb language sql as $$
  select tests.rows_as(p, format('select public.get_event(%L) as e', id)) -> 0 -> 'e'
$$;
create function pg_temp.listed(p text, id text) returns jsonb language sql as $$
  select (select i from jsonb_array_elements(tests.rows_as(p, $q$ select public.list_events('{"when":"upcoming","limit":100}') as r $q$) -> 0 -> 'r' -> 'items') i where i ->> 'id' = id)
$$;
create function pg_temp.creator_view(j jsonb) returns text language sql as $$
  select coalesce(j ->> 'createdBy', 'null') || '|' || coalesce(j ->> 'organizerId', 'null') || '|' || coalesce((j -> 'organizer') ->> 'id', 'null')
$$;

create temp table mine as
  select tests.rows_as('u-member', format('select public.add_event(%L::jsonb) as e', pg_temp.inp())) -> 0 -> 'e' ->> 'id' as id;
create temp table staff as
  select tests.rows_as('u-s12', format('select public.create_event(%L::jsonb, true) as e', pg_temp.inp(jsonb_build_object(
    'translations', jsonb_build_object('en', jsonb_build_object('title', 'Staff event', 'summary', 's', 'description', 'd'), 'bg', jsonb_build_object('title', 'Събитие', 'summary', 'с', 'description', 'о')),
    'location', jsonb_build_object('name', jsonb_build_object('en', 'Hall', 'bg', 'Зала'), 'address', jsonb_build_object('en', '', 'bg', ''), 'online', false, 'url', null))))) -> 0 -> 'e' ->> 'id' as id;

-- ---- who sees the creator ------------------------------------------------------------------------------------
select is(pg_temp.creator_view(pg_temp.get('u-s05', (select id from mine))), 'null|null|null', 'another member sees no creator, no organizer id and no organizer');
select is(pg_temp.creator_view(pg_temp.listed('u-s05', (select id from mine))), 'null|null|null', 'the list hides them too');
select is(pg_temp.creator_view(pg_temp.get('u-officer', (select id from mine))), 'null|null|null', 'the Secretary (not a manager) sees no creator');
select is(pg_temp.creator_view(pg_temp.get('u-s02', (select id from mine))), 'null|null|null', 'an officer without event.update sees no creator');
select is(pg_temp.creator_view(pg_temp.get('u-member', (select id from mine))), tests.uid('u-member') || '|' || tests.uid('u-member') || '|' || tests.uid('u-member'), 'the creator sees their own');
select is(pg_temp.creator_view(pg_temp.listed('u-member', (select id from mine))), tests.uid('u-member') || '|' || tests.uid('u-member') || '|' || tests.uid('u-member'), 'the creator sees their own in the list');
select is(pg_temp.creator_view(pg_temp.get('u-s01', (select id from mine))), tests.uid('u-member') || '|' || tests.uid('u-member') || '|' || tests.uid('u-member'), 'the Master Councillor (manager) sees the creator');
select is(pg_temp.creator_view(pg_temp.get('u-s12', (select id from mine))), tests.uid('u-member') || '|' || tests.uid('u-member') || '|' || tests.uid('u-member'), 'the Chairman sees the creator');
select is(pg_temp.creator_view(pg_temp.get('u-admin', (select id from mine))), tests.uid('u-member') || '|' || tests.uid('u-member') || '|' || tests.uid('u-member'), 'a system administrator sees the creator');
select is(pg_temp.get('u-s05', (select id from mine)) ->> 'addedByMember', 'true', 'everyone sees that a member added it');
select is(pg_temp.creator_view(pg_temp.get('u-s05', (select id from staff))), tests.uid('u-s12') || '|' || tests.uid('u-s12') || '|' || tests.uid('u-s12'), 'a staff-created event shows its organizer exactly as before');

-- ---- creator unlocks nothing else ------------------------------------------------------------------------------------
select is(tests.rows_as('u-s12', format('select public.add_event_note(%L, %L) as n', (select id from mine), 'Manager-only note')) -> 0 -> 'n' ->> 'body', 'Manager-only note', 'a manager adds an organizer note');
select is(jsonb_array_length(pg_temp.get('u-member', (select id from mine)) -> 'notes'), 0, 'the creator does not get the organizer notes in the event');
select is(jsonb_array_length(pg_temp.get('u-s12', (select id from mine)) -> 'notes'), 1, 'the manager does');
select is((select event_organizer_id from public.event_notes where event_id = (select id::uuid from mine)), null, 'the note is not tied to the creator as organizer');
select is(jsonb_array_length(tests.rows_as('u-member', format('select * from public.event_notes where event_id = %L', (select id from mine)))), 0, 'the creator cannot read the notes through the table either');
select ok(tests.throws_code('u-member', format('select public.event_participants(%L)', (select id from mine)), 'PT403'), 'the creator cannot read the participant list');
select ok(tests.throws_code('u-member', format('select public.record_attendance(%L, %L::jsonb)', (select id from mine), jsonb_build_array(jsonb_build_object('userId', tests.uid('u-s05'), 'status', 'present'))), 'PT403'), 'the creator cannot record attendance');
select ok(tests.throws_code('u-member', format('select public.add_event_note(%L, %L)', (select id from mine), 'mine'), 'PT403'), 'the creator cannot add organizer notes');
select ok(tests.throws_code('u-member', format('select public.set_participant_visibility(%L, %L)', (select id from mine), 'members'), 'PT403'), 'the creator cannot open the participant list');

-- ---- nothing the add wrote holds the title or a name ----------------------------------------------------------------------
select is((select count(*)::int from public.audit_log where action = 'event.added' and row_to_json(audit_log)::text ~* 'Тайно заглавие|Daniel|Даниел|Aleksandar|Александър|@example'), 0, 'the audit row holds no title, name or e-mail');
select is((select count(*)::int from public.notifications where title ->> 'key' like 'messages.notifications.eventAdded%' and row_to_json(notifications)::text ~* 'Тайно заглавие|Daniel|Даниел|Aleksandar|Александър|@example'), 0, 'the notifications hold no title, name or e-mail');
select is((select count(*)::int from public.notifications where title ->> 'key' like 'messages.notifications.eventAdded%' and actor_id is not null), 0, 'no notification names the creator as its actor (the read returns actorId to the client)');
select is(internal.audit_verify(), null, 'the audit chain verifies');
select finish();
rollback;
