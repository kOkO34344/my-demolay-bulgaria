-- Events lifecycle: create, update, publish, cancel, capacity, visibility, image, notes; permissions before
-- state, validation, notifications, idempotency, atomicity and the commit-time audit guard.
begin;
select plan(103);
select tests.set_now('2026-06-01T09:00:00Z');

-- A valid ch-1 event input (both languages complete); `over` replaces top-level keys.
create function pg_temp.inp(over jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object(
    'translations', jsonb_build_object(
      'en', jsonb_build_object('title', 'Lifecycle test event', 'summary', 'A summary.', 'description', 'A description.'),
      'bg', jsonb_build_object('title', 'Тестово събитие', 'summary', 'Резюме.', 'description', 'Описание.')),
    'scope', 'chapter', 'chapterId', 'c0a00000-0000-4000-8000-000000000001', 'category', 'meeting',
    'startsAt', '2026-07-01T15:00:00.000Z', 'endsAt', '2026-07-01T17:00:00.000Z',
    'location', jsonb_build_object('name', jsonb_build_object('en', 'Hall', 'bg', 'Зала'),
                                   'address', jsonb_build_object('en', '', 'bg', ''), 'online', false, 'url', null),
    'capacity', 20, 'registrationDeadline', null, 'participantVisibility', 'organizers') || over
$$;
create function pg_temp.ev(n int) returns text language sql as $$ select 'e2000000-0000-4000-8000-' || lpad(n::text, 12, '0') $$;
create function pg_temp.audit_rows(p_event text, p_action text) returns int language sql as $$
  select count(*)::int from public.audit_log where entity_type = 'event' and entity_id = p_event and action = p_action
$$;
-- runs a statement, forces the deferred audit guard, reports ok or the error message
create function pg_temp.commit_check(q text) returns text language plpgsql as $$
begin
  execute q;
  set constraints all immediate;
  set constraints all deferred;
  return 'ok';
exception when others then
  set constraints all deferred;
  return sqlerrm;
end $$;

-- ---- create ------------------------------------------------------------------------------------
select ok(tests.throws_code('u-member', format('select public.create_event(%L::jsonb, false)', pg_temp.inp()), 'PT403'), 'a member cannot create an event');
select ok(tests.throws_code('u-officer', format('select public.create_event(%L::jsonb, false)', pg_temp.inp()), 'PT403'), 'the secretary cannot create an event');
select ok(tests.throws_code('anon', format('select public.create_event(%L::jsonb, false)', pg_temp.inp()), '42501'), 'anon cannot create an event');

create temp table c_draft as
  select tests.rows_as('u-s01', format('select public.create_event(%L::jsonb, false) as e', pg_temp.inp())) -> 0 -> 'e' as e;
select is((select e ->> 'status' from c_draft), 'draft', 'the master councilor creates a draft');
select is(pg_temp.audit_rows((select e ->> 'id' from c_draft), 'event.created'), 1, 'creating writes one event.created row');
select is(pg_temp.audit_rows((select e ->> 'id' from c_draft), 'event.published'), 0, 'a draft writes no event.published row');
select is((select count(*)::int from public.notifications where title ->> 'key' = 'messages.notifications.eventPublished.title'), 0, 'a draft notifies nobody');
select is((select e ->> 'organizerId' from c_draft), tests.uid('u-s01')::text, 'the creator is the organizer');

select ok(tests.throws_code('u-s01', format('select public.create_event(%L::jsonb, true)', pg_temp.inp(jsonb_build_object('translations', jsonb_build_object('en', jsonb_build_object('title', 'Not approved', 'summary', 'a', 'description', 'a'), 'bg', jsonb_build_object('title', 'Не', 'summary', 'а', 'description', 'а'))))), 'PT403'),
  'creating with publish needs event.approve');
select is((select count(*)::int from public.events where title_en = 'Not approved'), 0, 'the refused publish left no row');
select ok(tests.throws_code('u-s01', format('select public.create_event(%L::jsonb, false)', pg_temp.inp('{"scope":"national","chapterId":null}')), 'PT403'), 'a chapter role cannot create a national event');

create temp table c_pub as
  select tests.rows_as('u-s12', format('select public.create_event(%L::jsonb, true) as e', pg_temp.inp('{"capacity":null}'))) -> 0 -> 'e' as e;
select is((select e ->> 'status' from c_pub), 'published', 'the chairman creates and publishes');
select is(pg_temp.audit_rows((select e ->> 'id' from c_pub), 'event.created') + pg_temp.audit_rows((select e ->> 'id' from c_pub), 'event.published'), 2, 'create with publish writes two audit rows');
select ok(tests.notified(tests.uid('u-member'), 'messages.notifications.eventPublished'), 'ch-1 members are notified of the new event');
select ok(not tests.notified(tests.uid('u-p01'), 'messages.notifications.eventPublished'), 'another chapter is not notified');
select ok(not tests.notified(tests.uid('u-s12'), 'messages.notifications.eventPublished'), 'the actor is not notified');
select ok(tests.throws_code('u-s12', format('select public.create_event(%L::jsonb, false)', pg_temp.inp('{"chapterId":"c0a00000-0000-4000-8000-000000000002"}')), 'PT403'), 'the ch-1 chairman cannot create a ch-2 event');

select is(tests.rows_as('u-national-officer', format('select public.create_event(%L::jsonb, false) as e', pg_temp.inp('{"scope":"national","chapterId":null}'))) -> 0 -> 'e' ->> 'scope', 'national', 'the national coordinator creates a national event');
select is(tests.rows_as('u-national-officer', format('select public.create_event(%L::jsonb, false) as e', pg_temp.inp('{"scope":"national","chapterId":"c0a00000-0000-4000-8000-000000000001"}'))) -> 0 -> 'e' -> 'chapterId', 'null'::jsonb, 'a national event stores no chapter');

select ok(tests.throws_code('u-s12', format('select public.create_event(%L::jsonb, false)', pg_temp.inp('{"endsAt":"2026-07-01T14:00:00.000Z"}')), 'PT422', 'validation.endBeforeStart'), 'ends before start is refused');
select ok(tests.throws_code('u-s12', format('select public.create_event(%L::jsonb, false)', pg_temp.inp('{"registrationDeadline":"2026-07-02T10:00:00.000Z"}')), 'PT422', 'messages.validation.deadlineAfterStart'), 'a deadline after the start is refused');
select ok(tests.throws_code('u-s12', format('select public.create_event(%L::jsonb, false)', pg_temp.inp('{"location":{"name":{"en":"x","bg":"x"},"address":{"en":"","bg":""},"online":true,"url":null}}')), 'PT422', 'validation.required'), 'an online event needs a url');
select ok(tests.throws_code('u-s12', format('select public.create_event(%L::jsonb, false)', pg_temp.inp('{"location":{"name":{"en":"x","bg":"x"},"address":{"en":"","bg":""},"online":true,"url":"http://example.org/x"}}')), 'PT422', 'validation.invalidUrl'), 'an online url must be https');
select ok(tests.throws_code('u-s12', format('select public.create_event(%L::jsonb, false)', pg_temp.inp('{"capacity":0}')), 'PT422', 'validation.tooSmall'), 'capacity 0 is refused');
select ok(tests.throws_code('u-s12', format('select public.create_event(%L::jsonb, false)', pg_temp.inp('{"translations":{"en":{"title":""},"bg":{"title":""}}}')), 'PT422', 'messages.validation.titleInOneLanguage'), 'both titles empty is refused');
select ok(tests.throws_code('u-s12', format('select public.create_event(%L::jsonb, false)', pg_temp.inp('{"chapterId":"00000000-0000-4000-8000-0000000000ff"}')), 'PT422', 'messages.validation.unknownChapter'), 'an unknown chapter is refused');

-- ---- publish -----------------------------------------------------------------------------------
create temp table c_en as
  select tests.rows_as('u-s12', format('select public.create_event(%L::jsonb, false) as e', pg_temp.inp('{"translations":{"en":{"title":"English only","summary":"s","description":"d"}}}'))) -> 0 -> 'e' as e;
select ok(tests.throws_code('u-s01', format('select public.publish_event(%L)', (select e ->> 'id' from c_draft)), 'PT403'), 'the master councilor cannot publish');
select ok(tests.throws_code('u-s12', format('select public.publish_event(%L)', (select e ->> 'id' from c_en)), 'PT422', 'eventsDb.errors.notReady'), 'an event with only English text cannot be published');
select is((select tests.keys(internal.event_ready_issues(x)) from public.events x where x.id = (select (e ->> 'id')::uuid from c_en)), array['translations.bg.title'], 'the readiness issues name the Bulgarian title');
select is(tests.rows_as('u-s12', format('select public.publish_event(%L) as e', (select e ->> 'id' from c_draft))) -> 0 -> 'e' ->> 'status', 'published', 'a complete draft is published');
select ok(tests.notified(tests.uid('u-s02'), 'messages.notifications.eventPublished'), 'publishing notifies the chapter');
select ok(tests.throws_code('u-s12', format('select public.publish_event(%L)', (select e ->> 'id' from c_draft)), 'PT409'), 'an already published event gives a conflict');
select ok(tests.throws_code('x-ch2-chairman', format('select public.publish_event(%L)', pg_temp.ev(7)), 'PT404'), 'a ch-2 chairman cannot even see a ch-1 draft');

-- ---- update, capacity, visibility, image ------------------------------------------------------
select ok(tests.throws_code('u-member', format('select public.update_event(%L, %L::jsonb)', pg_temp.ev(2), pg_temp.inp()), 'PT403'), 'a member cannot update an event');
select ok(tests.throws_code('u-member', format('select public.set_event_capacity(%L, 30)', pg_temp.ev(2)), 'PT403'), 'a member cannot change the capacity');
select ok(tests.throws_code('u-member', format('select public.set_participant_visibility(%L, ''organizers'')', pg_temp.ev(2)), 'PT403'), 'a member cannot change the participant list setting');
select ok(tests.throws_code('u-member', format('select public.set_event_image(%L, null)', pg_temp.ev(2)), 'PT403'), 'a member cannot set the image');

-- the update keeps the schedule: capacity 60 -> 50 and members -> organizers, no material change
create temp table u_same as
  select tests.rows_as('u-s12', format('select public.update_event(%L, %L::jsonb) as e', pg_temp.ev(2),
    pg_temp.inp(jsonb_build_object('capacity', 50, 'participantVisibility', 'organizers',
      'startsAt', (select starts_at from public.events where id = pg_temp.ev(2)::uuid), 'endsAt', (select ends_at from public.events where id = pg_temp.ev(2)::uuid),
      'registrationDeadline', (select registration_deadline from public.events where id = pg_temp.ev(2)::uuid),
      'location', (select jsonb_build_object('name', jsonb_build_object('en', location_name_en, 'bg', location_name_bg), 'address', jsonb_build_object('en', address_en, 'bg', address_bg), 'online', false, 'url', null) from public.events where id = pg_temp.ev(2)::uuid))))) -> 0 -> 'e' as e;
select is((select e ->> 'capacity' from u_same), '50', 'the update stores the new capacity');
select is(pg_temp.audit_rows(pg_temp.ev(2), 'event.updated'), 1, 'the update writes event.updated');
select is(pg_temp.audit_rows(pg_temp.ev(2), 'event.capacity_changed'), 1, 'a capacity change writes event.capacity_changed');
select is(pg_temp.audit_rows(pg_temp.ev(2), 'event.visibility_changed'), 1, 'a visibility change writes event.visibility_changed');
select is((select metadata from public.audit_log where action = 'event.capacity_changed' and entity_id = pg_temp.ev(2)), '{"to": 50, "from": 60}'::jsonb, 'the capacity audit row holds from and to');
select is((select count(*)::int from public.notifications where title ->> 'key' = 'messages.notifications.eventUpdated.title'), 0, 'an update without a material change notifies nobody');

select ok(tests.throws_code('u-s12', format('select public.set_event_capacity(%L, 9)', pg_temp.ev(3)), 'PT422', 'messages.validation.capacityBelowGoing'), 'capacity 9 on the 10-going event is refused');
select is(tests.rows_as('u-s12', format('select public.set_event_capacity(%L, 10) as e', pg_temp.ev(3))) -> 0 -> 'e' -> 'totals' ->> 'isFull', 'true', 'capacity equal to the going count is allowed and the event is full');
select ok(tests.throws_code('u-s12', format('select public.update_event(%L, %L::jsonb)', pg_temp.ev(3), pg_temp.inp('{"capacity":9}')), 'PT422', 'messages.validation.capacityBelowGoing'), 'update_event refuses a capacity below the going count');
select is(tests.rows_as('u-s12', format('select public.set_event_capacity(%L, null) as e', pg_temp.ev(2))) -> 0 -> 'e' -> 'capacity', 'null'::jsonb, 'a null capacity means unlimited');
select is(pg_temp.audit_rows(pg_temp.ev(2), 'event.capacity_changed'), 2, 'removing the limit writes another capacity row');
select is((select summary ->> 'key' from public.audit_log where action = 'event.capacity_changed' and entity_id = pg_temp.ev(2) order by seq desc limit 1), 'messages.audit.eventCapacityUnlimited', 'the unlimited change uses its own audit key');
select ok(tests.throws_code('u-s12', format('select public.set_event_capacity(%L, 20001)', pg_temp.ev(2)), 'PT422', 'validation.tooBig'), 'a capacity above 10000 is refused');
select ok(tests.throws_code('u-s12', format('select public.set_event_capacity(%L, 10)', pg_temp.ev(6)), 'PT409'), 'a cancelled event keeps its capacity');
select ok(tests.throws_code('u-s12', format('select public.update_event(%L, %L::jsonb)', pg_temp.ev(6), pg_temp.inp()), 'PT409'), 'a cancelled event cannot be updated');
select ok(tests.throws_code('u-s12', format('select public.set_participant_visibility(%L, ''everyone'')', pg_temp.ev(2)), 'PT422'), 'an unknown participant visibility is refused');
select ok(tests.throws_code('u-s12', format('select public.update_event(%L, %L::jsonb)', pg_temp.ev(2), pg_temp.inp('{"chapterId":"c0a00000-0000-4000-8000-000000000002"}')), 'PT403'), 'the ch-1 chairman cannot move an event to ch-2');
select ok(tests.throws_code('x-ch2-chairman', format('select public.update_event(%L, %L::jsonb)', pg_temp.ev(2), pg_temp.inp()), 'PT404'), 'another chapter cannot update the event (masked)');

-- a material change (the start moves) tells the repliers once; the image alone does not
create temp table u_move as
  select tests.rows_as('u-s12', format('select public.update_event(%L, %L::jsonb) as e', pg_temp.ev(2),
    pg_temp.inp(jsonb_build_object('capacity', null, 'participantVisibility', 'organizers', 'startsAt', '2026-06-12T15:30:00.000Z', 'endsAt', '2026-06-12T18:00:00.000Z',
      'registrationDeadline', '2026-06-10T20:59:00.000Z',
      'location', (select jsonb_build_object('name', jsonb_build_object('en', location_name_en, 'bg', location_name_bg), 'address', jsonb_build_object('en', address_en, 'bg', address_bg), 'online', false, 'url', null) from public.events where id = pg_temp.ev(2)::uuid))))) -> 0 -> 'e' as e;
select is((select e ->> 'startsAt' from u_move), '2026-06-12T15:30:00.000Z', 'the start time moved');
select ok(tests.notified(tests.uid('u-s02'), 'messages.notifications.eventUpdated'), 'a going member hears about a material change');
select ok(not tests.notified(tests.uid('u-s12'), 'messages.notifications.eventUpdated'), 'the actor does not');
select ok(not tests.notified(tests.uid('u-member'), 'messages.notifications.eventUpdated'), 'a member who did not reply does not');
create temp table n_before as select count(*)::int as n from public.notifications where title ->> 'key' = 'messages.notifications.eventUpdated.title';
select is(tests.rows_as('u-s12', format('select public.set_event_image(%L, %L) as e', pg_temp.ev(2), 'events/' || pg_temp.ev(2) || '/0a0b0c0d-0000-4000-8000-000000000001.webp')) -> 0 -> 'e' ->> 'imageUrl',
          'events/' || pg_temp.ev(2) || '/0a0b0c0d-0000-4000-8000-000000000001.webp', 'the image is stored as a storage key');
select is((select count(*)::int from public.notifications where title ->> 'key' = 'messages.notifications.eventUpdated.title'), (select n from n_before), 'an image change notifies nobody');
select ok(tests.throws_code('u-s12', format('select public.set_event_image(%L, %L)', pg_temp.ev(2), 'https://example.org/x.png'), 'PT422', 'eventsDb.errors.invalidImagePath'), 'an image url is refused');
select ok(tests.throws_code('u-s12', format('select public.set_event_image(%L, %L)', pg_temp.ev(2), 'events/' || pg_temp.ev(1) || '/a.png'), 'PT422'), 'an image path of another event is refused');
select ok(tests.throws_code('u-s12', format('select public.set_event_image(%L, %L)', pg_temp.ev(2), 'events/' || pg_temp.ev(2) || '/a.gif'), 'PT422'), 'an image with another extension is refused');

-- ---- cancel ------------------------------------------------------------------------------------
select ok(tests.throws_code('u-s01', format('select public.cancel_event(%L, ''Bad weather'')', pg_temp.ev(3)), 'PT403'), 'the master councilor cannot cancel');
select ok(tests.throws_code('u-s12', format('select public.cancel_event(%L, %L)', pg_temp.ev(3), ''), 'PT422'), 'an empty reason is refused');
select ok(tests.throws_code('u-s12', format('select public.cancel_event(%L, %L)', pg_temp.ev(3), repeat('x', 501)), 'PT422'), 'a 501 character reason is refused');
select ok(tests.throws_code('u-s12', format('select public.cancel_event(%L, ''Not needed'')', pg_temp.ev(7)), 'PT409'), 'a draft cannot be cancelled');
select is(tests.rows_as('u-s12', format('select public.cancel_event(%L, ''Venue unavailable'') as e', pg_temp.ev(3))) -> 0 -> 'e' ->> 'status', 'cancelled', 'the chairman cancels a published event');
select is((select summary -> 'params' ->> 'reason' from public.audit_log where action = 'event.cancelled' and entity_id = pg_temp.ev(3)), 'Venue unavailable', 'the audit row carries the reason');
select ok(tests.notified(tests.uid('u-s01'), 'messages.notifications.eventCancelled'), 'a going member is told');
select ok(tests.notified(tests.uid('u-s05'), 'messages.notifications.eventCancelled'), 'a maybe member is told');
select ok(not tests.notified(tests.uid('x-senior'), 'messages.notifications.eventCancelled'), 'a not_going member is not told');
select ok(not tests.notified(tests.uid('u-s12'), 'messages.notifications.eventCancelled'), 'the actor is not told');
select is((select count(*)::int from public.notifications where user_id = tests.uid('u-s01') and title ->> 'key' = 'messages.notifications.eventCancelled.title'), 1, 'each replier is told exactly once');
select ok(tests.throws_code('u-s12', format('select public.cancel_event(%L, ''Again'')', pg_temp.ev(3)), 'PT409'), 'a cancelled event cannot be cancelled again');

-- ---- idempotency -------------------------------------------------------------------------------
select is(tests.rows_as('u-s12', format('select public.set_event_capacity(%L, 70, %L) as e', pg_temp.ev(4), '11111111-1111-4111-8111-111111111111')) -> 0 -> 'e' ->> 'capacity', '70', 'a request id applies the change');
select is(tests.rows_as('u-s12', format('select public.set_event_capacity(%L, 70, %L) as e', pg_temp.ev(4), '11111111-1111-4111-8111-111111111111')) -> 0 -> 'e' ->> 'capacity', '70', 'the replay returns a freshly built result');
select is((select count(*)::int from public.audit_log where request_id = '11111111-1111-4111-8111-111111111111'), 1, 'the replay wrote no second audit row');
select ok(tests.throws_code('u-s12', format('select public.set_participant_visibility(%L, ''members'', %L)', pg_temp.ev(4), '11111111-1111-4111-8111-111111111111'), 'PT409', 'dbCore.errors.requestIdReused'), 'the same id for another action is a conflict');

-- ---- atomicity: a failing notification insert undoes the event change and its audit row ---------
create function pg_temp.boom() returns trigger language plpgsql as $$ begin raise exception 'notification insert failed'; end $$;
create trigger boom before insert on public.notifications for each row execute function pg_temp.boom();
select ok(tests.throws_code('u-s12', format('select public.publish_event(%L)', pg_temp.ev(7)), 'P0001', 'notification insert failed'), 'publishing fails when the notification cannot be stored');
drop trigger boom on public.notifications;
select is((select status from public.events where id = pg_temp.ev(7)::uuid), 'draft', 'the failed publish left the event a draft');
select is(pg_temp.audit_rows(pg_temp.ev(7), 'event.published'), 0, 'and left no audit row');

-- ---- notes -------------------------------------------------------------------------------------
select ok(tests.throws_code('u-member', format('select public.add_event_note(%L, ''Bring chairs'')', pg_temp.ev(2)), 'PT403'), 'a member cannot add a note');
select ok(tests.throws_code('u-par1', format('select public.add_event_note(%L, ''Bring chairs'')', pg_temp.ev(2)), 'PT403'), 'a parent cannot add a note');
select ok(tests.throws_code('x-ch2-chairman', format('select public.add_event_note(%L, ''Bring chairs'')', pg_temp.ev(2)), 'PT404'), 'another chapter gets not found');
create temp table note1 as
  select tests.rows_as('u-s12', format('select public.add_event_note(%L, %L) as n', pg_temp.ev(2), 'Secret note text 12345')) -> 0 -> 'n' as n;
select is(tests.keys((select n from note1)), array['authorId', 'body', 'createdAt', 'id'], 'a note has exactly the documented keys');
select is((select count(*)::int from public.audit_log where action = 'event.note_added' and entity_id = pg_temp.ev(2) and (summary::text || metadata::text) like '%Secret note%'), 0, 'the audit row never holds the note text');
select is(pg_temp.audit_rows(pg_temp.ev(2), 'event.note_added'), 1, 'adding a note writes event.note_added');
select ok(tests.throws_code('u-s12', format('select public.add_event_note(%L, ''x'')', pg_temp.ev(6)), 'PT409'), 'a cancelled event takes no notes');
select ok(tests.throws_code('u-s12', format('select public.add_event_note(%L, %L)', pg_temp.ev(2), '   '), 'PT422'), 'an empty note is refused');
select ok(tests.throws_code('u-s12', format('select public.add_event_note(%L, %L)', pg_temp.ev(2), repeat('n', app.limit('EVENT_NOTE_MAX') + 1)), 'PT422'), 'a note over the limit is refused');
select is(tests.rows_as('u-s12', format('select public.add_event_note(%L, %L) as n', pg_temp.ev(2), repeat('n', app.limit('EVENT_NOTE_MAX')))) -> 0 -> 'n' ->> 'body', repeat('n', app.limit('EVENT_NOTE_MAX')), 'a note of exactly the limit is stored');
select throws_ok($$ update public.event_notes set body = 'changed' $$, 'PT403', 'dbCore.errors.forbidden', 'notes cannot be updated, even by the owner');
select throws_ok($$ delete from public.event_notes $$, 'PT403', 'dbCore.errors.forbidden', 'notes cannot be deleted, even by the owner');
select ok(tests.throws_code('u-s12', $$ update public.event_notes set body = 'changed' $$, '42501'), 'and the chairman has no write privilege');

-- ---- audit guard -------------------------------------------------------------------------------
select is(pg_temp.commit_check($$ insert into public.events (scope, category, title_en, starts_at, ends_at, organizer_id, created_by)
  values ('national', 'meeting', 'Unaudited', internal.now() + interval '1 day', internal.now() + interval '2 days', tests.uid('u-s12'), tests.uid('u-s12')) $$), 'audit_missing', 'a direct insert without an audit row fails at commit');
select is(pg_temp.commit_check($$ with a as (select internal.audit_append('chapter.updated', 'chapter', 'c0a00000-0000-4000-8000-000000000001', 'c0a00000-0000-4000-8000-000000000001', null, 'messages.audit.chapterUpdated'))
  insert into public.events (scope, category, title_en, starts_at, ends_at, organizer_id, created_by)
  select 'national', 'meeting', 'Wrong audit', internal.now() + interval '1 day', internal.now() + interval '2 days', tests.uid('u-s12'), tests.uid('u-s12') from a $$), 'audit_missing', 'an unrelated audit row does not satisfy the guard');
select is(pg_temp.commit_check($$ update public.events set capacity = 33 where id = 'e2000000-0000-4000-8000-000000000005' $$), 'audit_missing', 'a direct update without an audit row fails at commit');
select is(pg_temp.commit_check($$ with a as (select internal.audit_append('event.updated', 'event', 'e2000000-0000-4000-8000-000000000004', null, null, 'messages.audit.eventUpdated'))
  update public.events set capacity = 34 where id = 'e2000000-0000-4000-8000-000000000004' and exists (select 1 from a) $$), 'ok', 'a matching audit row of the same transaction satisfies the guard');
select is(pg_temp.commit_check($$ insert into public.event_notes (event_id, author_id, body) values ('e2000000-0000-4000-8000-000000000004', tests.uid('u-s12'), 'direct') $$), 'audit_missing', 'a direct note insert fails at commit');
select throws_ok($$ update public.events set status = 'draft' where id = 'e2000000-0000-4000-8000-000000000002' $$, 'PT403', 'dbCore.errors.forbidden', 'a published event cannot go back to draft');
select throws_ok($$ update public.events set status = 'published' where id = 'e2000000-0000-4000-8000-000000000006' $$, 'PT403', 'dbCore.errors.forbidden', 'a cancelled event cannot be republished');

select * from finish();
rollback;
