-- Events participants and views: participant lists, person_ref only, totals, location url, month filter, exact keys.
begin;
select plan(35);
select tests.set_now('2026-06-01T09:00:00Z');

create function pg_temp.ev(n int) returns text language sql as $$ select 'e2000000-0000-4000-8000-' || lpad(n::text, 12, '0') $$;
create function pg_temp.parts(p text, n int) returns jsonb language sql as $$
  select coalesce(jsonb_agg(x.s), '[]'::jsonb) from jsonb_array_elements(
    tests.rows_as(p, format('select public.event_participants(%L) as s', pg_temp.ev(n)))) r(j), lateral (select r.j -> 's' as s) x
$$;
create function pg_temp.get(p text, n int) returns jsonb language sql as $$
  select tests.rows_as(p, format('select public.get_event(%L) as e', pg_temp.ev(n))) -> 0 -> 'e'
$$;
create function pg_temp.cnt(j jsonb, st text) returns int language sql as $$
  select count(*)::int from jsonb_array_elements(j) x where x ->> 'status' = st
$$;

-- members-visibility event (the installation, event 2)
select is(pg_temp.cnt(pg_temp.parts('u-member', 2), 'going'), 12, 'a member sees the going replies');
select is(pg_temp.cnt(pg_temp.parts('u-member', 2), 'maybe'), 2, 'a member sees the maybe replies');
select is(pg_temp.cnt(pg_temp.parts('u-member', 2), 'not_going'), 0, 'a member never sees not_going replies');
select is(tests.keys(pg_temp.parts('u-member', 2) -> 0), array['chapterId', 'person', 'respondedAt', 'status'], 'a participant has exactly person, chapterId, status, respondedAt');
select is(tests.keys(pg_temp.parts('u-member', 2) -> 0 -> 'person'), array['avatarUrl', 'displayName', 'id'], 'the person is exactly the person_ref set (no e-mail, username or phone)');
select is(pg_temp.parts('u-member', 2) -> 0 ->> 'status', 'going', 'going comes first');

-- hidden member u-s09 (the foundation fixtures hold no avatar paths, so this file sets one; rolled back):
update public.members set avatar_path = 'avatars/' || user_id::text || '/avatar.webp' where user_id = tests.uid('u-s09');
-- hidden member u-s09: avatar withheld from a plain member, visible to ch-1 staff with member.access.manage
select is((select x -> 'person' ->> 'avatarUrl' from jsonb_array_elements(pg_temp.parts('u-member', 2)) x where x -> 'person' ->> 'id' = tests.uid('u-s09')::text),
  null, 'the hidden minor shows no avatar to a plain member');
select ok((select x -> 'person' ->> 'displayName' is not null from jsonb_array_elements(pg_temp.parts('u-member', 2)) x where x -> 'person' ->> 'id' = tests.uid('u-s09')::text),
  'the hidden minor keeps the name in the list');
select ok((select x -> 'person' ->> 'avatarUrl' is not null from jsonb_array_elements(pg_temp.parts('u-officer', 2)) x where x -> 'person' ->> 'id' = tests.uid('u-s09')::text),
  'ch-1 staff sees the hidden minor avatar path');

-- organizers-only event (day of comfort, event 3; 10 going)
select ok(tests.throws_code('u-member', format('select public.event_participants(%L)', pg_temp.ev(3)), 'PT403'), 'a member cannot list an organizers-only event');
select is(pg_temp.cnt(pg_temp.parts('u-s12', 3), 'going'), 10, 'the chairman sees all ten going replies');
select is(pg_temp.cnt(pg_temp.parts('u-s12', 3), 'maybe'), 1, 'the chairman sees the maybe reply');
select is(pg_temp.cnt(pg_temp.parts('u-s12', 3), 'not_going'), 1, 'the chairman sees the not_going reply');

-- national organizers-only event (online workshop, event 12)
select ok(tests.throws_code('u-s12', format('select public.event_participants(%L)', pg_temp.ev(12)), 'PT403'), 'a ch-1 chairman cannot list a national organizers-only event');
select ok(jsonb_array_length(pg_temp.parts('u-national-officer', 12)) >= 4, 'national roles see every reply');

-- parents, other chapters, locked accounts
select ok(tests.throws_code('u-par1', format('select public.event_participants(%L)', pg_temp.ev(2)), 'PT403'), 'a parent gets no participant list');
select ok(tests.throws_code('x-ch2-chairman', format('select public.event_participants(%L)', pg_temp.ev(2)), 'PT404'), 'another chapter gets not found');
select ok(tests.throws_code('u-s10', format('select public.event_participants(%L)', pg_temp.ev(2)), 'PT403'), 'a suspended member is refused');
select ok(tests.throws_code('anon', format('select public.event_participants(%L)', pg_temp.ev(2)), '42501'), 'anon is denied');
select is((select count(*)::int from jsonb_array_elements(pg_temp.parts('u-officer', 1)) x where x -> 'person' ->> 'id' in (tests.uid('u-s10')::text, tests.uid('x-expelled')::text)),
  0, 'suspended and expelled attendees are excluded');

-- totals reach everyone who can see the event
select is(pg_temp.get('u-member', 3) -> 'totals', '{"going": 10, "maybe": 1, "notGoing": 1, "capacity": 12, "spotsLeft": 2, "isFull": false}'::jsonb,
  'totals on an organizers-only event for a plain member');
select is(pg_temp.get('u-member', 4) -> 'totals' ->> 'isFull', 'true', 'the full bowling event reports isFull');
select is(pg_temp.get('u-par1', 3) -> 'totals' ->> 'going', '10', 'a parent sees the totals');
select is(pg_temp.get('u-member', 4) -> 'myRsvp', 'null'::jsonb, 'myRsvp is null without a reply');
select is(pg_temp.get('u-member', 8) ->> 'myRsvp', 'going', 'myRsvp is the own reply');
select is(tests.rows_as('u-member', format('select public.rsvp_set(%L, ''going'') as r', pg_temp.ev(2))) -> 0 -> 'r' -> 'totals' ->> 'going',
  (pg_temp.get('u-member', 2) -> 'totals' ->> 'going'), 'get_event totals equal the rsvp_set totals');

-- the meeting link
select is(pg_temp.get('u-member', 12) -> 'location' -> 'url', 'null'::jsonb, 'a non-replier sees no meeting link');
select is(pg_temp.get('u-s01', 12) -> 'location' ->> 'url', 'https://meet.example.org/demolay-public-speaking', 'a going replier sees the meeting link');
select is(pg_temp.get('u-national-officer', 12) -> 'location' ->> 'url', 'https://meet.example.org/demolay-public-speaking', 'a manager sees the meeting link');

-- month filter: an event at 23:30 UTC on the last day of May belongs to June in Sofia
create temp table edge_event as
select tests.rows_as('u-s12', format($q$ select public.create_event(%L::jsonb, false) as e $q$, jsonb_build_object(
  'translations', jsonb_build_object('en', jsonb_build_object('title', 'Month edge event', 'summary', '', 'description', '')),
  'scope', 'chapter', 'chapterId', 'c0a00000-0000-4000-8000-000000000001', 'category', 'meeting',
  'startsAt', '2026-07-31T23:30:00.000Z', 'endsAt', '2026-08-01T01:00:00.000Z',
  'location', jsonb_build_object('name', jsonb_build_object('en', 'Hall', 'bg', 'Зала'), 'address', jsonb_build_object('en', '', 'bg', ''), 'online', false, 'url', null),
  'capacity', null, 'registrationDeadline', null, 'participantVisibility', 'organizers'))) -> 0 -> 'e' ->> 'id' as id;
select ok((select id is not null from edge_event), 'the edge event was created');
select ok(exists (select 1 from jsonb_array_elements(tests.rows_as('u-s12', $q$ select public.list_events('{"month":"2026-08"}') as l $q$) -> 0 -> 'l' -> 'items') x
                   where x ->> 'id' = (select id from edge_event)), 'the event of 23:30 UTC on 31 July is listed for August in Sofia');
select ok(not exists (select 1 from jsonb_array_elements(tests.rows_as('u-s12', $q$ select public.list_events('{"month":"2026-07"}') as l $q$) -> 0 -> 'l' -> 'items') x
                   where x ->> 'id' = (select id from edge_event)), 'and not for July');

-- exact keys
select is(tests.keys(pg_temp.get('u-s12', 2)), array['addedByMember', 'cancelledAt', 'cancelledReason', 'capacity', 'category', 'chapterId', 'chapterName', 'createdAt', 'createdBy', 'datePrecision', 'endsAt',
  'id', 'imageUrl', 'location', 'myRsvp', 'needsDetails', 'notes', 'obligatoryDay', 'organizer', 'organizerId', 'participantVisibility', 'photoCount', 'photos', 'publishedAt', 'registrationDeadline', 'revision', 'scope', 'startsAt', 'status',
  'totals', 'translations', 'translationStatus', 'updatedAt'], 'get_event has exactly the EventView keys');
select is(tests.keys(tests.rows_as('u-member', $q$ select public.list_events('{}') as l $q$) -> 0 -> 'l' -> 'items' -> 0),
  tests.keys(pg_temp.get('u-s12', 2)), 'list_events items have the same keys as get_event');
select is(tests.keys(tests.rows_as('u-member', $q$ select public.list_events('{}') as l $q$) -> 0 -> 'l'), array['items', 'total'], 'list_events returns items and total');

select * from finish();
rollback;
