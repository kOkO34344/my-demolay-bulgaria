-- M2i.1: public.add_event. Who may add, where, when; what the caller cannot set; replay; the audit row; the officers' notification.
begin;
select plan(42);
select tests.set_now('2026-06-01T09:00:00Z');

-- a Bulgarian-only chapter event input (one language is enough); `over` replaces top-level keys
create function pg_temp.inp(over jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object(
    'translations', jsonb_build_object('bg', jsonb_build_object('title', 'Тест на открито събитие', 'summary', '', 'description', '')),
    'scope', 'chapter', 'chapterId', 'c0a00000-0000-4000-8000-000000000001', 'category', 'social',
    'startsAt', '2026-07-01T15:00:00.000Z', 'endsAt', '2026-07-01T17:00:00.000Z',
    'location', jsonb_build_object('name', jsonb_build_object('en', '', 'bg', 'Зала'), 'address', jsonb_build_object('en', '', 'bg', ''), 'online', false, 'url', null),
    'capacity', null, 'registrationDeadline', null, 'participantVisibility', 'organizers') || over
$$;
create function pg_temp.add(p text, over jsonb default '{}', req uuid default null) returns jsonb language sql as $$
  select tests.rows_as(p, format('select public.add_event(%L::jsonb, null, %L) as e', pg_temp.inp(over), req)) -> 0 -> 'e'
$$;
create function pg_temp.audit_rows(p_event text, p_action text) returns int language sql as $$
  select count(*)::int from public.audit_log where entity_type = 'event' and entity_id = p_event and action = p_action
$$;
-- runs the statement as the persona, then forces the deferred audit guard; reports ok or the error message
create function pg_temp.commit_check(p text, q text) returns text language plpgsql as $$
begin
  perform tests.as_user(p);
  execute q;
  perform tests.reset();
  set constraints all immediate;
  set constraints all deferred;
  return 'ok';
exception when others then
  perform tests.reset();
  set constraints all deferred;
  return sqlerrm;
end $$;

-- first, before any direct fixture edit queues a guard check of its own
select is(pg_temp.commit_check('u-s03', format('select public.add_event(%L::jsonb)', pg_temp.inp())), 'ok', 'the commit-time audit guard accepts add_event');

-- a plain advisor of ch-1 (the fixtures have none without an office)
update public.members set member_type = 'advisor' where user_id = tests.uid('u-s06');

-- ---- who may add ------------------------------------------------------------------------------
create temp table a_member as select pg_temp.add('u-member') as e;
select is((select e ->> 'status' from a_member), 'published', 'an active member adds an event that is published at once');
select is((select e ->> 'addedByMember' from a_member), 'true', 'the event is marked as added by a member');
select is((select e ->> 'needsDetails' from a_member) || '|' || (select e ->> 'revision' from a_member), 'false|1', 'it is not a placeholder and starts at revision 1');
select is((select e ->> 'createdBy' from a_member), tests.uid('u-member')::text, 'the creator sees their own id on it');
select is((select translation_status_en from public.events where id = (select (e ->> 'id')::uuid from a_member)), 'missing', 'the missing language is marked missing');
select is((select e ->> 'status' from (select pg_temp.add('u-s06') as e) x), 'published', 'an advisor adds an event');
select is((select e ->> 'status' from (select pg_temp.add('u-s02') as e) x), 'published', 'a chapter officer (Senior Councillor) adds an event');
select is((select e ->> 'status' from (select pg_temp.add('u-s01') as e) x), 'published', 'the Master Councillor adds an event');

select is(tests.rows_as('u-s05', format('select public.get_event(%L) as e', (select e ->> 'id' from a_member))) -> 0 -> 'e' ->> 'status', 'published', 'another member of the chapter reads it');
select ok(tests.throws_code('u-p01', format('select public.get_event(%L)', (select e ->> 'id' from a_member)), 'PT404'), 'a member of another chapter cannot see it');

select ok(tests.throws_code('u-parent', format('select public.add_event(%L::jsonb)', pg_temp.inp()), 'PT403'), 'a parent cannot add an event');
select ok(tests.throws_code('x-senior', format('select public.add_event(%L::jsonb)', pg_temp.inp()), 'PT403'), 'a senior without an office cannot add an event');
select ok(tests.throws_code('u-s10', format('select public.add_event(%L::jsonb)', pg_temp.inp()), 'PT403'), 'a suspended member cannot add an event');
select ok(tests.throws_code('u-s11', format('select public.add_event(%L::jsonb)', pg_temp.inp()), 'PT403'), 'a pending member cannot add an event');
select ok(tests.throws_code('anon', format('select public.add_event(%L::jsonb)', pg_temp.inp()), '42501'), 'anon cannot add an event');
select ok(tests.throws_code('u-p01', format('select public.add_event(%L::jsonb)', pg_temp.inp()), 'PT403'), 'a member of another chapter cannot add to ch-1');
select ok(tests.throws_code('u-member', format('select public.add_event(%L::jsonb)', pg_temp.inp('{"scope":"national","chapterId":null}')), 'PT403'), 'a member cannot add a national event');
select ok(tests.throws_code('u-admin', format('select public.add_event(%L::jsonb)', pg_temp.inp('{"scope":"national","chapterId":null}')), 'PT403'), 'not even the sysadmin adds a national event through add_event');
select ok(tests.throws_code('u-member', format('select public.add_event(%L::jsonb)', pg_temp.inp('{"chapterId":"c0a00000-0000-4000-8000-000000000002"}')), 'PT403'), 'a member cannot add to another chapter');

-- ---- window, content ----------------------------------------------------------------------------
select ok(tests.throws_code('u-s05', format('select public.add_event(%L::jsonb)', pg_temp.inp('{"startsAt":"2026-05-29T15:00:00.000Z","endsAt":"2026-05-29T17:00:00.000Z"}')), 'PT422', 'eventsOpenDb.errors.dateWindow'), 'a start more than a day back is refused');
select ok(tests.throws_code('u-s05', format('select public.add_event(%L::jsonb)', pg_temp.inp('{"startsAt":"2028-01-01T15:00:00.000Z","endsAt":"2028-01-01T17:00:00.000Z"}')), 'PT422', 'eventsOpenDb.errors.dateWindow'), 'a start more than 548 days ahead is refused');
select is((select e ->> 'status' from (select pg_temp.add('u-s05', '{"startsAt":"2026-05-31T15:00:00.000Z","endsAt":"2026-05-31T17:00:00.000Z"}') as e) x), 'published', 'yesterday is still inside the window');
select ok(tests.throws_code('u-s07', format('select public.add_event(%L::jsonb)', pg_temp.inp('{"translations":{"bg":{"title":""}}}')), 'PT422', 'messages.validation.titleInOneLanguage'), 'a title in one language is required');
select ok(tests.throws_code('u-s07', format('select public.add_event(%L::jsonb)', pg_temp.inp('{"endsAt":"2026-07-01T14:00:00.000Z"}')), 'PT422', 'validation.endBeforeStart'), 'ends before start is refused');
select ok(tests.throws_code('u-s07', format('select public.add_event(%L::jsonb)', pg_temp.inp('{"location":{"name":{"en":"","bg":"x"},"address":{"en":"","bg":""},"online":false,"url":"http://example.org/x"}}')), 'PT422', 'validation.invalidUrl'), 'a link must be https');

-- the caller sets nothing about status, organizer, flags, image or the participant list
create temp table a_forced as select pg_temp.add('u-s08', jsonb_build_object('status', 'draft', 'organizerId', tests.uid('u-s01'), 'createdBy', tests.uid('u-s01'),
  'needsDetails', true, 'openAdded', false, 'imageUrl', 'events/forced.jpg', 'image_path', 'events/forced.jpg', 'participantVisibility', 'members')) as e;
select is((select e ->> 'status' from a_forced), 'published', 'the status cannot be set');
select is((select organizer_id || '|' || created_by from public.events where id = (select (e ->> 'id')::uuid from a_forced)), tests.uid('u-s08') || '|' || tests.uid('u-s08'), 'organizer and creator are the caller');
select is((select needs_details::text || '|' || open_added::text || '|' || participant_visibility || '|' || coalesce(image_path, 'none') from public.events where id = (select (e ->> 'id')::uuid from a_forced)), 'false|true|organizers|none', 'flags, participant list and image cannot be set');

-- ---- replay, audit, notification --------------------------------------------------------------------
create temp table a_req as select pg_temp.add('u-s09', '{}', 'a0000000-0000-4000-8000-000000000001') as e;
select is((pg_temp.add('u-s09', '{}', 'a0000000-0000-4000-8000-000000000001')) ->> 'id', (select e ->> 'id' from a_req), 'a replay by request id returns the same event');
select is((select count(*)::int from public.events where created_by = tests.uid('u-s09')), 1, 'a replay writes no second event');
select is(pg_temp.audit_rows((select e ->> 'id' from a_req), 'event.added'), 1, 'one event.added row, written once');
select is((select summary -> 'params' from public.audit_log where entity_id = (select e ->> 'id' from a_req) and action = 'event.added'), '{}'::jsonb, 'the audit summary carries no params');
select is((select tests.keys(metadata) from public.audit_log where entity_id = (select e ->> 'id' from a_req) and action = 'event.added'), array['chapterId', 'eventId'], 'the audit metadata is ids only');
select is((select count(*)::int from public.audit_log where entity_id = (select e ->> 'id' from a_req) and row_to_json(audit_log)::text like '%Тест на открито%'), 0, 'no audit row holds the title');
select is(pg_temp.audit_rows((select e ->> 'id' from a_req), 'event.created'), 0, 'no event.created row (that action is for the managers)');

-- M2i.7 widened the audience from the officers to the whole chapter (see 98_events_email_audience.sql for the full rules)
select ok((select array_agg(n.user_id order by n.user_id) from public.notifications n where n.title ->> 'key' = 'messages.notifications.eventAdded.title'
             and n.link ->> 'entityId' = (select e ->> 'id' from a_member))
  @> (select array_agg(u order by u) from unnest(array[tests.uid('u-s01'), tests.uid('u-s12'), tests.uid('u-advisor'), tests.uid('u-officer'), tests.uid('x-multi')]) u),
  'the Master Councillor, the Chairmen and the Secretaries of the chapter are still notified');
select ok(tests.notified(tests.uid('u-admin'), 'messages.notifications.eventAddedAdmin'), 'a system administrator is notified, in the neutral wording');
select ok(tests.notified(tests.uid('u-s05'), 'messages.notifications.eventAdded') and not tests.notified(tests.uid('u-p01'), 'messages.notifications.eventAdded'), 'an ordinary member of the chapter is notified, another chapter is not');
select ok(not tests.notified(tests.uid('x-locked-suspended'), 'messages.notifications.eventAdded'), 'a locked officer is not notified');
select is((select tests.keys(title -> 'params') from public.notifications where user_id = tests.uid('u-officer') and title ->> 'key' = 'messages.notifications.eventAdded.title' limit 1), array['chapterId', 'eventId'], 'the notification params are the event id and the chapter id only');
select is((select count(*)::int from public.notifications where user_id = tests.uid('u-s01') and title ->> 'key' = 'messages.notifications.eventAdded.title' and actor_id = tests.uid('u-s01')), 0, 'the Master Councillor adding an event does not notify themselves');
select finish();
rollback;
