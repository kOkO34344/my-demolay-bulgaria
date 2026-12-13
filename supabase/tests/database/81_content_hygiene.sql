-- Content hygiene: function settings, no caller uid parameters, no now() in bodies, the one view,
-- grants and RLS on every content table, and the permission literals.
begin;
select plan(16);

create temp table post_fns as
  select p.oid, n.nspname, p.proname, p.prosecdef, p.proconfig, pg_get_functiondef(p.oid) as def, pg_get_function_arguments(p.oid) as args
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where (n.nspname in ('public', 'internal', 'app') and (p.proname like '%post%'))
     and p.proname not in ('post_err');

select ok((select count(*) from post_fns) >= 30, 'the content functions exist');
select is((select count(*)::int from post_fns where not coalesce(proconfig, '{}') @> array['search_path=""']), 0, 'every post function sets search_path to the empty path') ;
select is((select count(*)::int from post_fns where nspname = 'public' and args ~* '\m(p_uid|p_user|p_user_id|p_actor|p_viewer)\M'), 0, 'no public post function takes a caller uid');
select is((select count(*)::int from post_fns where def ~* '(?<![.\w])now\s*\(\s*\)'), 0, 'no post function reads now()');
select is((select count(*)::int from post_fns where def ~* 'current_timestamp|clock_timestamp|statement_timestamp'), 0, 'no post function reads another wall clock');
select is((select array_agg(c.relname::text order by c.relname) from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and c.relkind = 'v' and c.relname like '%post%'), array['public_posts'], 'public_posts is the only content view');
select is((select count(*)::int from pg_depend d join pg_rewrite r on r.oid = d.objid join pg_class v on v.oid = r.ev_class
            join pg_proc p on p.oid = d.refobjid join pg_namespace pn on pn.oid = p.pronamespace
            where v.relname = 'public_posts' and pn.nspname = 'internal'), 0, 'public_posts references nothing in internal');

select is((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and c.relname in ('posts', 'post_translations', 'post_photos', 'post_attachments', 'post_related', 'post_reads', 'post_transitions')
              and c.relrowsecurity and c.relforcerowsecurity), 7, 'RLS is enabled and forced on all seven content tables');
select is((select count(*)::int from information_schema.role_table_grants
            where table_schema = 'public' and table_name in ('posts', 'post_translations', 'post_photos', 'post_attachments', 'post_related', 'post_reads', 'post_transitions')
              and grantee = 'anon'), 0, 'anon holds no grant on a content table');
select is((select count(*)::int from information_schema.role_table_grants
            where table_schema = 'public' and table_name in ('posts', 'post_translations', 'post_photos', 'post_attachments', 'post_related', 'post_reads', 'post_transitions')
              and grantee = 'authenticated' and privilege_type <> 'SELECT'), 0, 'authenticated holds no write grant on a content table');
select is((select count(*)::int from information_schema.role_table_grants
            where table_schema = 'public' and table_name = 'post_transitions' and grantee in ('authenticated', 'anon')), 0, 'post_transitions has no grant for authenticated or anon');
select is((select count(*)::int from pg_policies where schemaname = 'public' and tablename = 'post_transitions'), 0, 'post_transitions has no policy: only definer code reads it');
select is((select count(*)::int from pg_policies where schemaname = 'public' and tablename in ('posts', 'post_translations', 'post_photos', 'post_attachments', 'post_related', 'post_reads') and cmd <> 'SELECT'), 0, 'the content tables have SELECT policies only');
select is((select count(*)::int from internal.require_audit_registry where table_name::text like '%post%'), 5, 'five post tables are registered with the audit guard (post_reads is not)') ;

-- every permission literal used by the content functions is a catalogue permission
select is((select count(*)::int from (
              select distinct m[1] as code from post_fns, regexp_matches(def, '''((?:feed\.read|post\.(?:create|update|submit|approve|publish|archive)|translation\.(?:create|review)))''', 'g') m) lits
            where code not in (select code from app.permissions)), 0, 'every permission literal exists in app.permissions');
select is((select count(*)::int from information_schema.routine_privileges where specific_schema = 'public' and routine_name like '%post%' and grantee = 'anon'), 0, 'anon holds no execute grant on a post RPC');

select * from finish();
rollback;
