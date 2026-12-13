-- Events hygiene: function settings and privileges, table privileges and policies, reference data, permission literals.
begin;
select plan(21);

create temp table ev_fns as
select p.oid, n.nspname, p.proname, p.prosecdef, p.proconfig, p.oid::regprocedure as sig
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname in ('public', 'app', 'internal')
   and (p.proname ~ '^(event|events_|rsvps_|attendance_|release_user_rsvps|can_view_event|can_see_event)'
        or p.proname in ('create_event', 'update_event', 'publish_event', 'cancel_event', 'set_event_capacity', 'set_participant_visibility',
                         'set_event_image', 'rsvp_set', 'record_attendance', 'add_event_note', 'list_events', 'get_event'));

select cmp_ok((select count(*)::int from ev_fns), '>=', 30, 'the events functions were found');
select is_empty($$ select sig from ev_fns where not coalesce(proconfig @> array['search_path=""'], false) $$, 'every events function has search_path=''''');
select is_empty($$ select sig from ev_fns where has_function_privilege('anon', oid, 'execute') $$, 'anon cannot execute any events function');
select is_empty($$ select sig from ev_fns where has_function_privilege('public', oid, 'execute') and nspname <> 'app' $$,
  'PUBLIC cannot execute any events function outside app');
select is_empty($$ select sig from ev_fns where nspname = 'internal' and has_function_privilege('authenticated', oid, 'execute') $$,
  'no internal events function is executable by authenticated');
select is_empty($$ select sig from ev_fns where nspname = 'public' and not has_function_privilege('authenticated', oid, 'execute') $$,
  'every public events RPC is executable by authenticated');

-- tables
select is((select count(*)::int from pg_class c where c.relnamespace = 'public'::regnamespace
            and c.relname in ('events', 'event_notes', 'rsvps', 'attendance', 'events_transitions') and c.relrowsecurity and c.relforcerowsecurity), 5,
  'all five tables have enabled and forced row level security');
select is_empty($$ select tablename || '.' || policyname from pg_policies where schemaname = 'public'
  and tablename in ('events', 'event_notes', 'rsvps', 'attendance', 'events_transitions') and cmd <> 'SELECT' $$, 'only SELECT policies exist');
select is_empty($$ select tablename from pg_policies where schemaname = 'public' and tablename = 'events_transitions' $$, 'events_transitions has no policy');
select is_empty($$ select t || ':' || p from unnest(array['events', 'event_notes', 'rsvps', 'attendance', 'events_transitions']) t,
  unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) p
  where has_table_privilege('authenticated', 'public.' || t, p) $$, 'authenticated holds no write privilege on any table');
select is_empty($$ select t || ':' || p from unnest(array['events', 'event_notes', 'rsvps', 'attendance', 'events_transitions']) t,
  unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) p where has_table_privilege('anon', 'public.' || t, p) $$, 'anon holds no privilege on any table');
select is(has_table_privilege('authenticated', 'public.events_transitions', 'SELECT'), false, 'authenticated cannot read events_transitions');
select is_empty($$ select policyname from pg_policies where schemaname = 'public'
  and tablename in ('events', 'event_notes', 'rsvps', 'attendance') and (qual ~* 'true' and qual !~* 'app\.') $$, 'no policy is a plain using (true)');

-- reference data and audit registry
select is((select array_agg(from_status || '>' || to_status order by from_status) from public.events_transitions), array['draft>published', 'published>cancelled'],
  'events_transitions holds exactly the two allowed transitions');
select is((select count(*)::int from internal.require_audit_registry where table_name in ('public.events'::regclass, 'public.event_notes'::regclass, 'public.attendance'::regclass)), 3,
  'the three audited tables are registered');
select is((select count(*)::int from internal.require_audit_registry where table_name = 'public.rsvps'::regclass), 0, 'rsvps is self-service and not registered');
select is_empty($$ select a from unnest(array['event.created', 'event.updated', 'event.published', 'event.cancelled', 'event.capacity_changed',
  'event.visibility_changed', 'event.note_added', 'attendance.recorded']) a where a not in (select code from app.audit_actions) $$, 'every audit action exists');

-- no view in this item
select is_empty($$ select viewname from pg_views where schemaname = 'public' and definition ~* '\m(events|rsvps|attendance|event_notes)\M' $$, 'no public view reads the events tables');

-- permission literals in policies and function bodies exist in app.permissions
create temp table ev_literals as
select distinct m[1] as code from (
  select regexp_matches(coalesce(qual, '') || ' ' || coalesce(with_check, ''), '''((?:event|attendance)\.[a-z_.]+)''', 'g') as m
    from pg_policies where schemaname = 'public' and tablename in ('events', 'event_notes', 'rsvps', 'attendance')
  union all
  select regexp_matches(pg_get_functiondef(oid), '''((?:event|attendance)\.[a-z_.]+)''', 'g') from ev_fns where nspname in ('public', 'app', 'internal')) x;
select cmp_ok((select count(*)::int from ev_literals), '>=', 8, 'permission literals were found');
select is_empty($$ select code from ev_literals where code not in (select code from app.permissions)
  and code not in (select code from app.audit_actions) $$, 'every permission literal exists in app.permissions');
select is((select count(*)::int from storage.buckets where id = 'event-images' and not public and file_size_limit = 2097152), 1, 'the event-images bucket is private with a 2 MB limit');

select * from finish();
rollback;
