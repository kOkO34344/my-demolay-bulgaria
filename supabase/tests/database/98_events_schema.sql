-- M2i.1 (band 98): the columns, the event_fills table, the revision trigger, the audit actions and the grants of open events.
begin;
select plan(23);
select tests.set_now('2026-06-01T09:00:00Z');

select has_column('public', 'events', 'open_added', 'events.open_added exists');
select has_column('public', 'events', 'needs_details', 'events.needs_details exists');
select has_column('public', 'events', 'revision', 'events.revision exists');
select is((select column_default from information_schema.columns where table_schema = 'public' and table_name = 'events' and column_name = 'revision'), '1', 'revision starts at 1');
select throws_ok($$ update public.events set open_added = true, needs_details = true where id = 'e2000000-0000-4000-8000-000000000002' $$, '23514', null, 'an event cannot be both member-added and a placeholder');

select has_table('public', 'event_fills', 'event_fills exists');
select ok((select relforcerowsecurity and relrowsecurity from pg_class where oid = 'public.event_fills'::regclass), 'event_fills has forced row level security');
select ok(not has_table_privilege('authenticated', 'public.event_fills', 'select') and not has_table_privilege('anon', 'public.event_fills', 'select')
  and not has_table_privilege('authenticated', 'public.event_fills', 'insert') and not has_table_privilege('authenticated', 'public.event_fills', 'update'),
  'event_fills has no grant for authenticated or anon');
select ok(tests.throws_code('u-s01', 'select * from public.event_fills', '42501'), 'a signed-in user cannot read event_fills');

-- the revision trigger: content changes bump it, an RSVP does not
create temp table rev as select revision as r0 from public.events where id = 'e2000000-0000-4000-8000-000000000002';
select tests.rows_as('u-member', $$ select public.rsvp_set('e2000000-0000-4000-8000-000000000002', 'maybe') $$);
select is((select revision from public.events where id = 'e2000000-0000-4000-8000-000000000002'), (select r0 from rev), 'an RSVP does not bump the revision');
update public.events set image_path = 'events/x.jpg' where id = 'e2000000-0000-4000-8000-000000000002';
select is((select revision from public.events where id = 'e2000000-0000-4000-8000-000000000002'), (select r0 from rev), 'a non-content change does not bump the revision');
update public.events set title_en = 'Retitled by the schema test' where id = 'e2000000-0000-4000-8000-000000000002';
select is((select revision from public.events where id = 'e2000000-0000-4000-8000-000000000002'), (select r0 + 1 from rev), 'a title change bumps the revision');
update public.events set needs_details = true where id = 'e2000000-0000-4000-8000-000000000002';
select is((select revision from public.events where id = 'e2000000-0000-4000-8000-000000000002'), (select r0 + 2 from rev), 'setting needs_details bumps the revision');

-- audit actions and the commit-time guard list
select is((select count(*)::int from app.audit_actions where code in ('event.added', 'event.details_filled', 'event.placeholder_dismissed')), 3, 'the three audit actions are registered');
select ok((select allowed_actions @> array['event.added', 'event.details_filled', 'event.placeholder_dismissed'] from internal.require_audit_registry where table_name = 'public.events'::regclass),
  'the guard of public.events accepts the new actions');
select ok((select allowed_actions @> array['event.created', 'event.updated', 'event.cancelled', 'event.imported'] from internal.require_audit_registry where table_name = 'public.events'::regclass),
  'the earlier guard actions are kept');

-- grants: the four public functions for signed-in users only; the helpers for nobody
select is((select count(*)::int from (values ('public.add_event(jsonb,uuid,uuid)'), ('public.fill_event_details(uuid,jsonb,int,uuid)'),
    ('public.dismiss_event_placeholder(uuid,text,int,uuid)'), ('public.my_event_prompts()')) f(sig)
  where has_function_privilege('authenticated', f.sig, 'execute') and not has_function_privilege('anon', f.sig, 'execute')), 4, 'the four RPCs are executable by authenticated and not by anon');
select ok(not has_function_privilege('authenticated', 'internal.event_chapter_officers(uuid)', 'execute') and not has_function_privilege('anon', 'internal.event_chapter_officers(uuid)', 'execute'), 'the officer helper is not executable by clients');
select ok(not has_function_privilege('authenticated', 'internal.event_json(public.events,boolean)', 'execute'), 'event_json is still not executable by clients');
select ok(not has_function_privilege('authenticated', 'internal.events_revision_bump()', 'execute') and not has_function_privilege('authenticated', 'internal.event_notes_open_denorm()', 'execute'), 'the trigger functions are not executable by clients');
select ok((select bool_and(prosecdef) from pg_proc where pronamespace in ('public'::regnamespace, 'internal'::regnamespace)
  and proname in ('add_event', 'fill_event_details', 'dismiss_event_placeholder', 'my_event_prompts', 'event_chapter_officers')), 'the new functions are security definer');
select ok((select bool_and(proconfig @> array['search_path=""']) from pg_proc where pronamespace in ('public'::regnamespace, 'internal'::regnamespace)
  and proname in ('add_event', 'fill_event_details', 'dismiss_event_placeholder', 'my_event_prompts', 'event_chapter_officers', 'update_event', 'cancel_event', 'event_json')), 'every new or replaced function pins search_path');
select ok(tests.throws_code('anon', $$ select public.my_event_prompts() $$, '42501'), 'anon cannot call my_event_prompts');
select finish();
rollback;
