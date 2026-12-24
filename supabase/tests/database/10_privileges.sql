-- Invariant lints over schemas public and app (and internal where stated). Each assertion lists the
-- offenders, so a failure names the object. Allowlists are data: tests.lint_allow.
begin;
select plan(30);

-- Functions that belong to an extension are not ours.
create temp table lint_functions on commit drop as
select p.oid, n.nspname as schema, p.proname as name, p.prosecdef, p.proconfig, p.prosrc, p.proargnames, p.proargmodes
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname in ('public', 'app', 'internal')
   and p.prokind in ('f', 'p')
   and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e');

-- 1. RLS enabled and forced on every table
select is_empty($$ select c.oid::regclass::text from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname in ('public', 'app') and c.relkind in ('r', 'p') and not (c.relrowsecurity and c.relforcerowsecurity) $$,
  'every table in public and app has RLS enabled and forced');

-- 2. authenticated holds SELECT only, on the documented set; nothing else
select is_empty($$ select table_schema || '.' || table_name || ':' || privilege_type from information_schema.role_table_grants
  where grantee = 'authenticated' and table_schema in ('public', 'app') and privilege_type <> 'SELECT'
    and (table_schema || '.' || table_name) not in (select name from tests.lint_allow where kind = 'direct_write') $$,
  'authenticated has no write privilege on any table (outside tests.lint_allow direct_write)');
select is_empty($$ select table_schema || '.' || table_name || '.' || column_name from information_schema.column_privileges
  where grantee = 'authenticated' and table_schema in ('public', 'app') and privilege_type in ('INSERT', 'UPDATE')
    and (table_schema || '.' || table_name) not in (select name from tests.lint_allow where kind = 'direct_write') $$,
  'authenticated has no column-level INSERT or UPDATE grant');
-- The complete set, foundation and domains together: a new SELECT grant (table or column level) must be
-- added here on purpose, so an unplanned grant fails this test instead of passing unnoticed.
select is(
  (select array_agg(t order by t) from (
     select (table_schema || '.' || table_name)::text as t from information_schema.role_table_grants
      where grantee = 'authenticated' and table_schema in ('public', 'app') and privilege_type = 'SELECT'
     union
     select (table_schema || '.' || table_name)::text from information_schema.column_privileges
      where grantee = 'authenticated' and table_schema in ('public', 'app') and privilege_type = 'SELECT') x),
  array['public.attendance', 'public.chapter_details', 'public.chapter_questionnaire_responses', 'public.chapters', 'public.consent_documents',
        'public.event_notes', 'public.event_photos', 'public.events', 'public.helpdesk_messages', 'public.helpdesk_tickets', 'public.invitations', 'public.member_private', 'public.members',
        'public.notification_prefs', 'public.notifications', 'public.onboarding_answers',
        'public.parent_child_links', 'public.position_role_mappings', 'public.position_role_mappings_v',
        'public.post_attachments', 'public.post_photos', 'public.post_reads', 'public.post_related',
        'public.post_translations', 'public.posts', 'public.public_chapters', 'public.public_posts',
        'public.registry_chapter_codes', 'public.registry_exceptions', 'public.registry_import_changes',
        'public.registry_imports', 'public.registry_people', 'public.resource_download_counts',
        'public.resource_download_log', 'public.resource_uploads', 'public.resources',
        'public.role_assignments', 'public.role_assignments_v', 'public.rsvps', 'public.special_assignments',
        'public.special_assignments_v', 'public.translation_reviews', 'public.translation_reviews_v'],
  'authenticated reads exactly the documented objects, foundation and domains together');

-- 3. anon: only public_chapters and registered anon objects
select is_empty($$ select table_schema || '.' || table_name from information_schema.role_table_grants
  where grantee = 'anon' and table_schema in ('public', 'app')
    and (table_schema || '.' || table_name) not in (select name from tests.lint_allow where kind = 'anon_object') $$,
  'anon reads nothing but registered objects (public_chapters)');
select is_empty($$ select table_schema || '.' || table_name || '.' || column_name from information_schema.column_privileges
  where grantee = 'anon' and table_schema in ('public', 'app')
    and (table_schema || '.' || table_name) not in (select name from tests.lint_allow where kind = 'anon_object') $$,
  'anon has no column-level privilege either');

-- 4. function privileges
select is_empty($$ select schema || '.' || name from lint_functions
  where (has_function_privilege('anon', oid, 'execute') or has_function_privilege('public'::name, oid, 'execute'))
    and (schema || '.' || name) not in (select name from tests.lint_allow where kind = 'anon_function') $$,
  'no function in public, app or internal is executable by PUBLIC or anon unless registered');
select is_empty($$ select schema || '.' || name from lint_functions where schema = 'internal' and has_function_privilege('authenticated', oid, 'execute') $$,
  'no function in internal is executable by authenticated');
select is(
  (select coalesce(array_agg(schema || '.' || name order by schema || '.' || name), '{}') from lint_functions
    where has_function_privilege('service_role', oid, 'execute')
      and not has_function_privilege('authenticated', oid, 'execute') and not has_function_privilege('anon', oid, 'execute')),
  (select coalesce(array_agg(name order by name), '{}') from tests.lint_allow where kind = 'service_function'),
  'service_role-only functions equal tests.lint_allow service_function');
select is_empty($$ select f.schema || '.' || f.name from lint_functions f
  where f.schema in ('app', 'public') and has_function_privilege('authenticated', f.oid, 'execute')
    and exists (select 1 from unnest(coalesce(f.proargnames, '{}')) a
                 where a in ('p_uid', 'p_actor', 'p_caller', 'p_viewer', 'p_as_user', 'uid'))
    and (f.schema || '.' || f.name) not in (select name from tests.lint_allow where kind = 'service_function') $$,
  'no client function takes a caller uid (p_uid, p_actor, p_caller, p_viewer, p_as_user, uid)');
select is_empty($$ select schema || '.' || name from lint_functions
  where schema in ('app', 'public') and name in ('can_manage_member', 'can_verify_account') $$,
  'can_manage_member and can_verify_account exist only in internal');
select is_empty($$ select schema || '.' || name from lint_functions
  where prosecdef and not coalesce(array_to_string(proconfig, ',') like '%search_path=""%', false) $$,
  'every SECURITY DEFINER function sets search_path to the empty path');
select is_empty($$ select schema || '.' || name from lint_functions
  where schema = 'internal' and name <> 'now' and prosrc ~* '(^|[^._a-z0-9])(now\(\)|current_date)' $$,
  'no bare now() or current_date in function bodies outside internal.now');
select is_empty($$ select schema || '.' || name from lint_functions
  where schema in ('app', 'public') and prosrc ~* '(^|[^._a-z0-9])(now\(\)|current_date)' $$,
  'no bare now() or current_date in app or public function bodies');

-- 5. policies
create temp table lint_policies on commit drop as
select schemaname, tablename, policyname, coalesce(qual, '') || ' ' || coalesce(with_check, '') as text, qual
  from pg_policies where schemaname in ('public', 'storage', 'app');
select is_empty($$ select tablename || '.' || policyname from lint_policies
  where (length(text) - length(replace(text, 'auth.uid()', ''))) / 10
     <> (length(text) - length(replace(text, 'SELECT auth.uid()', ''))) / 17 $$,
  'every auth.uid() in a policy is wrapped as (select auth.uid())');
select is_empty($$ select p.tablename || '.' || p.policyname || ' -> ' || m[1] from lint_policies p,
  lateral regexp_matches(p.text, '(app\.[a-z_]+)\(', 'g') m
  where m[1] not in (select name from tests.lint_allow where kind in ('policy_helper', 'per_row_policy_helper')) $$,
  'policies call only registered helpers');
select is_empty($$ select tablename || '.' || policyname from lint_policies
  where btrim(coalesce(qual, '')) = 'true' and ('public.' || tablename) not in (select name from tests.lint_allow where kind = 'using_true') $$,
  'using(true) appears only on registered tables');
select is_empty($$ select p.tablename || '.' || p.policyname || ' -> ' || m[1] from lint_policies p,
  lateral regexp_matches(p.text, '(app\.[a-z_]+)\(', 'g') m
  where m[1] in (select name from tests.lint_allow where kind = 'per_row_policy_helper')
    and p.tablename in ('members', 'audit_log', 'notifications') $$,
  'no per-row helper on a table that can grow large');

-- 6. every FK column and every *_id policy column leads a full index
select is_empty($$ select c.conrelid::regclass || ' ' || c.conname from pg_constraint c
  where c.contype = 'f' and c.connamespace in ('public'::regnamespace, 'app'::regnamespace)
    and not exists (select 1 from pg_index i where i.indrelid = c.conrelid and i.indpred is null
                      and (i.indkey::int2[])[0:cardinality(c.conkey) - 1] = c.conkey) $$,
  'every foreign key column is indexed (a full index leads with it)');
select is_empty($$ select p.tablename || '.' || a.attname from lint_policies p
  join pg_class t on t.relname = p.tablename and t.relnamespace = p.schemaname::regnamespace
  join pg_attribute a on a.attrelid = t.oid and a.attnum > 0 and not a.attisdropped
  where a.attname ~ '_id$' and p.text ~ ('\m' || a.attname || '\M')
    and not exists (select 1 from pg_index i where i.indrelid = t.oid and i.indpred is null and (i.indkey::int2[])[0] = a.attnum) $$,
  'every *_id column used in a policy is indexed');

-- 7. PII tables
select is_empty($$ select c.oid::regclass::text from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname in ('public', 'app') and c.relkind = 'r' and obj_description(c.oid, 'pg_class') like 'PII%'
    and (not c.relforcerowsecurity or exists (select 1 from information_schema.role_table_grants g
          where g.grantee = 'anon' and g.table_schema = n.nspname and g.table_name = c.relname)) $$,
  'every table commented PII or PII+MINORS has forced RLS and zero anon privileges');
select is_empty($$ select c.oid::regclass::text from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r' and obj_description(c.oid, 'pg_class') is null $$,
  'every table in public documents its data class in a comment (PII, PII+MINORS or a description)');

-- 8. column-level secrecy of members (a definer helper bypasses RLS, direct reads do not)
select ok(tests.throws_code('u-s03', 'select dem_id from public.members', '42501'), 'select dem_id from members fails for authenticated');
select ok(tests.throws_code('u-s03', 'select status_reason from public.members', '42501'), 'status_reason is not granted');
select ok(tests.throws_code('u-s03', 'select bio from public.members', '42501'), 'bio is not granted');
select is(tests.rows_as('u-s03', $$ select app.is_active() as v $$), '[{"v": true}]'::jsonb, 'a definer helper reads members as authenticated (bypasses RLS)');

-- 9. views
select is_empty($$ select c.oid::regclass::text from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'v'
  and pg_get_viewdef(c.oid) ~ 'internal\.' $$, 'no view definition references schema internal');

-- 10. denormalization consistency
select is_empty($$ select ra.id from public.role_assignments ra join public.members m on m.user_id = ra.user_id where ra.member_chapter_id is distinct from m.chapter_id
  union all select sa.id from public.special_assignments sa join public.members m on m.user_id = sa.user_id where sa.member_chapter_id is distinct from m.chapter_id
  union all select l.id from public.parent_child_links l join public.members m on m.user_id = l.child_id where l.child_chapter_id is distinct from m.chapter_id $$,
  'member_chapter_id and child_chapter_id equal the chapter derived from the member row');

-- every literal passed to a permission helper (policies and function bodies) is a known permission
select is_empty($$
  select src, m[1] as literal from (
    select 'policy ' || tablename || '.' || policyname as src, coalesce(qual, '') || ' ' || coalesce(with_check, '') as txt from pg_policies where schemaname in ('public', 'storage')
    union all
    select 'function ' || schema || '.' || name, prosrc from lint_functions
  ) x, lateral regexp_matches(txt,
    '(?:can_for|can_obj|can_owner|can_anywhere|can_in_chapter|can_national|can_any_chapter|can_all_chapters|can_read_addressed|app\.can|chapters_for|holds_all_chapters|holds_national|audience_with_permission)\s*\(\s*(?:[^''()]*,\s*)?''([a-z_]+(?:\.[a-z_]+)+)''', 'g') m
  where m[1] not in (select code from app.permissions) $$,
  'every permission literal in a policy or function body exists in app.permissions');

-- every security_invoker view is selectable as a persona (none exists in the foundation)
select is((select count(*)::int from pg_class c where c.relkind = 'v' and c.relnamespace = 'public'::regnamespace
            and coalesce('security_invoker=true' = any (c.reloptions), false)
            and not (tests.rows_as('u-s01', format('select 1 as x from public.%I limit 1', c.relname)) is not null)), 0,
  'every security_invoker view is selectable as a persona');

select * from finish();
rollback;
