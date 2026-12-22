-- Resources hygiene: function settings and privileges, table privileges and RLS, column secrecy, the audit
-- registrations and the exact key sets of the DTOs.
begin;
select plan(26);

select tests.set_now('2026-06-01 12:30:00+00');

create function pg_temp.keys_c(j jsonb) returns text[] language sql immutable as $$
  select array_agg(k order by k collate "C") from jsonb_object_keys(j) k
$$;

create temp table band_fns on commit drop as
select p.oid, n.nspname as schema, p.proname as name
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where (n.nspname = 'public' and p.proname in ('begin_resource_upload', 'create_resource', 'update_resource', 'archive_resource',
          'restore_resource', 'request_resource_download', 'list_resources', 'get_resource'))
    or (n.nspname = 'app' and p.proname = 'resource_upload_slot_open')
    or (n.nspname = 'internal' and p.proname like 'resource\_%');

select is((select count(*)::int from band_fns), 8 + 1 + 10, 'the band holds 8 client RPCs, 1 policy helper and 10 internal helpers');
select is_empty($$ select schema || '.' || name from band_fns where not coalesce(array_to_string((select proconfig from pg_proc where oid = band_fns.oid), ',') like '%search_path=""%', false) $$,
  'every function of the band sets an empty search_path');
select is_empty($$ select schema || '.' || name from band_fns where has_function_privilege('anon', oid, 'execute') or has_function_privilege('public'::name, oid, 'execute') $$,
  'no function of the band is executable by PUBLIC or anon');
select is_empty($$ select schema || '.' || name from band_fns where schema in ('public', 'app') and not has_function_privilege('authenticated', oid, 'execute') $$,
  'every client function and the policy helper is executable by authenticated');
select is_empty($$ select schema || '.' || name from band_fns where schema = 'internal' and has_function_privilege('authenticated', oid, 'execute') $$,
  'no internal helper is executable by authenticated');
select is_empty($$ select b.name from band_fns b join pg_proc p on p.oid = b.oid where b.schema = 'public' and not p.prosecdef $$,
  'every client RPC is SECURITY DEFINER with an explicit gate');
select is_empty($$ select b.name from band_fns b join pg_proc p on p.oid = b.oid, lateral unnest(coalesce(p.proargnames, '{}')) a
  where b.schema in ('public', 'app') and a in ('p_uid', 'p_actor', 'p_caller', 'p_viewer', 'p_as_user', 'uid') $$, 'no client function of the band takes a caller uid');
select is_empty($$ select b.name from band_fns b join pg_proc p on p.oid = b.oid
  where p.prosrc ~* '(^|[^._a-z0-9])(now\(\)|current_date)' $$, 'no bare now() or current_date in the band');
select is((select count(*)::int from pg_proc p join band_fns b on b.oid = p.oid where b.name in ('create_resource', 'update_resource', 'archive_resource', 'restore_resource')
            and 'p_request_id' = any (p.proargnames)), 4, 'only the four audited RPCs take p_request_id');

-- tables
select is_empty($$ select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace
  and c.relname in ('resources', 'resource_download_counts', 'resource_uploads', 'resource_download_log')
  and not (c.relrowsecurity and c.relforcerowsecurity) $$, 'RLS is enabled and forced on the four tables');
select is_empty($$ select table_name || ':' || privilege_type from information_schema.role_table_grants
  where table_schema = 'public' and table_name in ('resources', 'resource_download_counts', 'resource_uploads', 'resource_download_log')
    and grantee in ('authenticated', 'anon') and (privilege_type <> 'SELECT' or grantee = 'anon') $$, 'authenticated holds SELECT only and anon nothing on the band tables');
select is_empty($$ select table_name || '.' || column_name from information_schema.column_privileges
  where table_schema = 'public' and table_name in ('resources', 'resource_download_counts', 'resource_uploads', 'resource_download_log')
    and grantee in ('authenticated', 'anon') and privilege_type in ('INSERT', 'UPDATE', 'REFERENCES') $$, 'no column-level write grant on the band tables');
select is_empty($$ select policyname from pg_policies where tablename in ('resources', 'resource_download_counts', 'resource_uploads', 'resource_download_log')
  and policyname !~ '^(resources|resource_download_counts|resource_uploads|resource_download_log)_select_[a-z]+$' $$, 'policies are named <table>_<cmd>_<who> and only select exists');
select is((select count(*)::int from pg_policies where schemaname = 'storage' and policyname like 'resources\_%'), 2, 'the bucket has exactly two policies (insert, and select while the reservation is open)');

-- column secrecy
select ok(tests.throws_code('u-officer', 'select storage_path from public.resources', '42501'), 'storage_path is not readable by authenticated');
select ok(tests.throws_code('u-admin', 'select storage_bucket from public.resources', '42501'), 'storage_bucket is not readable by authenticated');
select ok(tests.throws_code('u-admin', 'select content_type from public.resources', '42501'), 'content_type is not readable by authenticated');
select ok(tests.throws_code('u-admin', 'select checksum_sha256 from public.resources', '42501'), 'checksum_sha256 is not readable by authenticated');
select ok(tests.throws_code('u-member', 'select * from public.resources', '42501'), 'select * is refused (it would include the storage columns)');

-- audit registration
-- M3.7 (band 90) widens the list with the two translation actions, so the four own actions are checked as a subset.
select ok((select allowed_actions from internal.require_audit_registry where table_name = 'public.resources'::regclass)
  @> array['resource.created', 'resource.updated', 'resource.archived', 'resource.restored'], 'public.resources is registered with its four actions');
select is((select entity_type || '/' || key_column from internal.require_audit_registry where table_name = 'public.resources'::regclass), 'resource/id', 'the guard keys on entity type resource and the row id');
select is((select count(*)::int from internal.require_audit_registry where table_name = 'public.resource_download_counts'::regclass), 0, 'the download counter is not registered');
select is((select count(*)::int from tests.audited_rpcs where rpc in ('create_resource', 'update_resource', 'archive_resource', 'restore_resource')), 4, 'the four audited RPCs are in the registry (72_meta_audit runs them)');

-- key sets
select is(pg_temp.keys_c(tests.rows_as('u-member', 'select public.list_resources() as l') -> 0 -> 'l'), array['items', 'total'], 'list_resources returns {items, total}');
select is(pg_temp.keys_c(tests.rows_as('u-member', 'select public.list_resources() as l') -> 0 -> 'l' -> 'items' -> 0),
  array['archivedAt', 'category', 'chapterId', 'chapterName', 'createdAt', 'downloadCount', 'fileName', 'fileSize', 'fileType', 'id', 'language',
        'status', 'translationStatus', 'translations', 'updatedAt', 'uploadedBy', 'uploader', 'version', 'visibility'], 'a list item holds exactly the ResourceView keys');
select is(pg_temp.keys_c(tests.rows_as('u-member', format('select public.request_resource_download(%L) as r', tests.uid('res-welcome-guide'))) -> 0 -> 'r'),
  array['bucket', 'contentType', 'fileName', 'fileSize', 'path', 'reader', 'requestedAt', 'resourceId', 'watermark'], 'request_resource_download holds exactly the documented keys');

select * from finish();
rollback;
