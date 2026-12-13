-- comms-audit structure: the broadcast table, its audit guard, the privilege and naming lints for the new
-- objects, absence of messaging, the pure scope predicate and the single notify_users definition.
begin;
select plan(24);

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

-- table and privileges
select is((select c.relrowsecurity and c.relforcerowsecurity from pg_class c where c.oid = 'public.notification_broadcasts'::regclass), true,
  'notification_broadcasts has RLS enabled and forced');
select is(has_table_privilege('anon', 'public.notification_broadcasts', 'select,insert,update,delete'), false, 'anon has no privilege on notification_broadcasts');
select is(has_table_privilege('authenticated', 'public.notification_broadcasts', 'insert,update,delete'), false, 'authenticated has no write privilege on notification_broadcasts');
select is(has_table_privilege('authenticated', 'public.notification_broadcasts', 'truncate'), false, 'authenticated cannot truncate notification_broadcasts');
select is((select count(*)::int from pg_policies where schemaname = 'public' and tablename = 'notification_broadcasts' and cmd = 'SELECT'), 1,
  'notification_broadcasts has exactly one select policy');
select is((select array_agg(a.attname::text order by a.attname) from pg_attribute a where a.attrelid = 'public.notification_broadcasts'::regclass and a.attnum > 0 and not a.attisdropped),
  array['body', 'category', 'chapter_id', 'created_at', 'email_count', 'id', 'link', 'recipient_count', 'request_id', 'scope', 'sent_by', 'title'],
  'notification_broadcasts has the documented columns');

-- audit registration and the commit-time guard
select is((select r.entity_type || '/' || r.key_column || '/' || array_to_string(r.allowed_actions, ',') from internal.require_audit_registry r where r.table_name = 'public.notification_broadcasts'::regclass),
  'notification/id/notification.broadcast', 'the audit registry row names entity type, key column and the allowed action');
select is(pg_temp.commit_check($$
  select internal.audit_append('chapter.updated', 'chapter', 'unrelated', null, null, 'messages.audit.chapterUpdated', '{}', '{}', null, true);
  insert into public.notification_broadcasts (request_id, sent_by, scope, chapter_id, category, title, body)
  values (gen_random_uuid(), tests.uid('u-s01'), 'chapter', 'c0a00000-0000-4000-8000-000000000001', 'chapter', '{"en":"a","bg":"б"}', '{"en":"a","bg":"б"}') $$),
  'audit_missing', 'a direct insert with only an unrelated audit row fails with audit_missing');
select is(pg_temp.commit_check($$
  insert into public.notification_broadcasts (request_id, sent_by, scope, chapter_id, category, title, body)
  values (gen_random_uuid(), tests.uid('u-s01'), 'national', 'c0a00000-0000-4000-8000-000000000001', 'chapter', '{}', '{}') $$) like '%violates check constraint%', true,
  'a national broadcast cannot carry a chapter, a chapter broadcast must');

-- no messaging
select is_empty($$ select p.proname from pg_proc p where p.pronamespace in ('public'::regnamespace, 'app'::regnamespace, 'internal'::regnamespace) and p.proname like 'message\_%' $$,
  'no message_* function exists');
select is_empty($$ select c.relname from pg_class c where c.relnamespace in ('public'::regnamespace, 'app'::regnamespace, 'internal'::regnamespace) and c.relname in ('messages', 'in_app_messages') $$,
  'no messages table exists');

-- function lints for the new objects
create temp table mine on commit drop as
select p.oid, n.nspname as schema, p.proname as name, p.prosecdef, p.proconfig, p.proargnames
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where (n.nspname = 'public' and p.proname in ('notification_list', 'notification_unread_count', 'notification_mark_read', 'notification_mark_all_read',
          'notification_preferences_get', 'notification_preferences_update', 'notification_broadcast', 'audit_list', 'audit_for_entity', 'audit_for_member', 'audit_export'))
    or (n.nspname = 'internal' and p.proname in ('broadcast_audience', 'pref_enabled_count', 'audit_scope_ok', 'audit_entry_json', 'audit_query_rows'));
select is((select count(*)::int from mine), 16, 'all sixteen comms-audit functions exist');
select is_empty($$ select schema || '.' || name from mine where not coalesce(array_to_string(proconfig, ',') like '%search_path=""%', false) $$,
  'every new function sets search_path to the empty path');
select is_empty($$ select schema || '.' || name from mine where schema = 'internal' and has_function_privilege('authenticated', oid, 'execute') $$,
  'no new internal function is executable by authenticated');
select is_empty($$ select schema || '.' || name from mine where schema = 'public' and (has_function_privilege('anon', oid, 'execute') or has_function_privilege('public'::name, oid, 'execute')) $$,
  'no new RPC is executable by anon or PUBLIC');
select is_empty($$ select name from mine where schema = 'public' and not has_function_privilege('authenticated', oid, 'execute') $$,
  'every new RPC is executable by authenticated');
select is_empty($$ select m.name from mine m where exists (select 1 from unnest(coalesce(m.proargnames, '{}')) a where a in ('p_uid', 'p_actor', 'p_caller', 'p_viewer', 'p_as_user', 'uid')) $$,
  'no new function takes a caller uid');
select is((select count(*)::int from mine m where m.schema = 'public' and 'p_request_id' = any (coalesce(m.proargnames, '{}'))), 1,
  'only the audited broadcast takes a request id');

-- the pure scope predicate
select is(internal.audit_scope_ok(array['c0a00000-0000-4000-8000-000000000001']::uuid[], false, 'c0a00000-0000-4000-8000-000000000001'), true, 'a chapter reader sees its own chapter rows');
select is(internal.audit_scope_ok(array['c0a00000-0000-4000-8000-000000000001']::uuid[], false, 'c0a00000-0000-4000-8000-000000000002'), false, 'a chapter reader does not see another chapter');
select is(internal.audit_scope_ok(array['c0a00000-0000-4000-8000-000000000001']::uuid[], false, null), false, 'a chapter reader does not see null-chapter rows');
select is(internal.audit_scope_ok('{}'::uuid[], true, null), true, 'a national holder sees null-chapter rows');

-- notify_users
select is((select count(*)::int from pg_proc where pronamespace = 'internal'::regnamespace and proname = 'notify_users'), 1, 'notify_users has exactly one definition');
select is((select pg_get_function_identity_arguments(oid) from pg_proc where pronamespace = 'internal'::regnamespace and proname = 'notify_users'),
  'p_users uuid[], p_category text, p_key text, p_params jsonb, p_link jsonb, p_actor uuid, p_dedupe_key text, p_broadcast_id uuid',
  'notify_users keeps the foundation signature');

select * from finish();
rollback;
