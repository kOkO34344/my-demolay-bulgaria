-- Admin shapes and privileges: the key sets of the result shapes, the *_v views as seen by a holder,
-- an unrelated member and another chapter's chairman, anon denial on every admin object, the
-- search_path of every admin function, the internal.* privileges, the audited-RPC registrations,
-- no bare now() and an index behind every foreign key of the admin tables.
begin;
select plan(34);

select tests.set_now('2026-06-01T00:00:00Z');

create function pg_temp.call(p text, q text) returns jsonb language sql as $$
  select tests.rows_as(p, format('select (%s) as r', q)) -> 0 -> 'r'
$$;
create temp table admin_fns on commit drop as
  select p.oid, n.nspname as sch, p.proname, p.prosecdef, p.proconfig, p.prosrc
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where (n.nspname, p.proname) in (
     ('internal', 'admin_caller'), ('internal', 'admin_denial_reason'), ('internal', 'admin_member_visible'), ('internal', 'apply_mapped_role'),
     ('internal', 'can_create_special_assignment'), ('internal', 'can_revoke_special_assignment'), ('internal', 'check_assign_role'),
     ('internal', 'holds_at_scope'), ('internal', 'mapping_json'), ('internal', 'parse_mapping_input'), ('internal', 'parse_scope'),
     ('internal', 'purge_registry_rows'), ('internal', 'registry_exception_json'), ('internal', 'registry_gate'),
     ('internal', 'registry_identity_key'), ('internal', 'registry_job_json'), ('internal', 'registry_open_exception'),
     ('internal', 'registry_person'), ('internal', 'registry_plan_hash'), ('internal', 'registry_result_json'),
     ('public', 'assign_role'), ('public', 'check_assign_role'), ('public', 'create_position_mapping'),
     ('public', 'create_special_assignment'), ('public', 'delete_position_mapping'), ('public', 'end_role'),
     ('public', 'get_registry_import'), ('public', 'ignore_registry_exception'), ('public', 'list_imported_positions'),
     ('public', 'list_registry_exceptions'), ('public', 'list_registry_imports'), ('public', 'preview_position_mapping'),
     ('public', 'reapply_position_mappings'), ('public', 'registry_import_apply'), ('public', 'registry_import_create'),
     ('public', 'registry_import_discard'), ('public', 'registry_import_stage'), ('public', 'registry_import_validate'),
     ('public', 'registry_status'), ('public', 'resolve_registry_exception'), ('public', 'revoke_special_assignment'),
     ('public', 'update_position_mapping'));

-- ---- result shapes (exact key sets, as in supabase/contracts/admin.ts) ---------------------------------------------------------
select is(tests.keys(pg_temp.call('u-admin', $$ public.check_assign_role('ch_jc', '{"level":"chapter","chapterIds":["c0a00000-0000-4000-8000-000000000001"]}', tests.uid('x-adult-member')) $$)),
  array['allowed','reason'], 'check_assign_role returns the CheckAssignRole keys');
select is(tests.keys(pg_temp.call('u-admin', $$ public.assign_role(tests.uid('x-adult-member'), 'ch_jc', '{"level":"chapter","chapterIds":["c0a00000-0000-4000-8000-000000000001"]}', 'Shape check') $$)),
  array['assignedAt','assignedBy','endedAt','id','mappingId','reason','role','scope','source','userId'], 'assign_role returns the RoleAssignment keys');
select is(tests.keys(tests.rows_as('u-admin', $$ select public.list_imported_positions() as r $$) -> 0 -> 'r'), array['code','level','mappingId','memberCount','title'], 'list_imported_positions returns the ImportedPositionSummary keys');
select is(tests.keys(pg_temp.call('u-admin', $$ public.registry_status() $$)), array['importedMemberCount','lastImportAt','lastImportStatus','openExceptionCount'], 'registry_status returns the IntegrationStatus keys');
select is(tests.keys(pg_temp.call('u-admin', $$ public.list_registry_imports() $$) -> 0), array['appliedAt','counts','filename','id','rowCount','status','uploadedAt','uploadedBy'], 'list_registry_imports returns the RegistryJob keys');
select is(tests.keys(pg_temp.call('u-admin', $$ public.list_registry_exceptions() $$) -> 0), array['createdAt','details','externalRef','id','jobId','kind','resolution','status'], 'list_registry_exceptions returns the RegistryException keys');
select is(tests.keys(pg_temp.call('u-admin', $$ public.preview_position_mapping('CH_SECRETARY') $$)), array['affectedMemberCount','exampleScope','matchedMapping','positionCode','role','scopeLevel'], 'preview_position_mapping returns the MappingPreview keys');
select is(tests.keys(pg_temp.call('u-admin', $$ public.registry_status() $$)) @> array['lastImportAt'], true, 'the registry status keeps its date keys even without an import');

-- ---- the views ---------------------------------------------------------------------------------------------------------------
select is(jsonb_array_length(tests.rows_as('u-treasurer', $$ select id from public.role_assignments_v where id = '60000000-0000-4000-8000-000000000101' $$)), 1, 'a holder reads their own role term through role_assignments_v');
select is(jsonb_array_length(tests.rows_as('x-adult-member', $$ select id from public.role_assignments_v where id = '60000000-0000-4000-8000-000000000101' $$)), 0, 'an unrelated member does not');
select is(jsonb_array_length(tests.rows_as('u-s12', $$ select id from public.role_assignments_v where id = '60000000-0000-4000-8000-000000000101' $$)), 1, 'the chairman of the home chapter (role.read) does');
select is(jsonb_array_length(tests.rows_as('x-ch2-chairman', $$ select id from public.role_assignments_v where id = '60000000-0000-4000-8000-000000000101' $$)), 0, 'the chairman of another chapter does not');
select is(jsonb_array_length(tests.rows_as('x-adult-member', $$ select id from public.special_assignments_v where id = '60000000-0000-4000-8000-000000000201' $$)), 0, 'an unrelated member does not read a special assignment');
select is(jsonb_array_length(tests.rows_as('x-senior', $$ select id from public.special_assignments_v where id = '60000000-0000-4000-8000-000000000201' $$)), 1, 'the holder reads their special assignment');
select is(jsonb_array_length(tests.rows_as('x-ch2-chairman', $$ select id from public.special_assignments_v where id = '60000000-0000-4000-8000-000000000201' $$)), 0, 'the chairman of another chapter does not');
select is(jsonb_array_length(tests.rows_as('x-adult-member', $$ select id from public.position_role_mappings_v $$)), 0, 'a member without role.read reads no mapping');
select ok(jsonb_array_length(tests.rows_as('u-s12', $$ select id from public.position_role_mappings_v $$)) > 20, 'a chairman (role.read) reads the mappings');
select ok(jsonb_array_length(tests.rows_as('u-admin', $$ select id from public.position_role_mappings_v $$)) > 20, 'the administrator reads the mappings');

-- ---- anon and privileges -----------------------------------------------------------------------------------------------------
select is((select count(*)::int from admin_fns where has_function_privilege('anon', oid, 'execute')), 0, 'anon has no execute on any admin function');
select is((select count(*)::int from admin_fns where sch = 'internal' and has_function_privilege('authenticated', oid, 'execute')), 0, 'authenticated has no execute on any internal admin function');
select is((select count(*)::int from admin_fns where sch = 'public' and not has_function_privilege('authenticated', oid, 'execute')), 0, 'authenticated may execute every public admin RPC');
select is((select count(*)::int from information_schema.role_table_grants
            where grantee in ('anon', 'public') and table_schema = 'public'
              and (table_name like 'registry\_%' or table_name in ('role_assignments_v', 'special_assignments_v', 'position_role_mappings_v'))), 0,
  'anon holds no privilege on the registry tables or the views');
select is((select count(*)::int from information_schema.role_table_grants
            where grantee = 'authenticated' and table_schema = 'public' and table_name like 'registry\_%'
              and privilege_type <> 'SELECT'), 0, 'authenticated has no write grant on the registry tables');
select is((select count(*)::int from information_schema.role_table_grants where grantee = 'authenticated' and table_name = 'registry_import_rows'), 0, 'authenticated has no grant at all on registry_import_rows');
select is((select count(*)::int from admin_fns where prosecdef and not (proconfig @> array['search_path=""'])), 0, 'every admin definer function sets search_path to the empty string');
select is((select count(*)::int from admin_fns where sch = 'public' and not prosecdef), 0, 'every public admin RPC is a definer function');
select is((select count(*)::int from admin_fns where prosrc ~ '(^|[^.a-z_])now\(\)'), 0, 'no admin function calls a bare now()');

-- ---- audited RPCs ------------------------------------------------------------------------------------------------------------
select is((select count(*)::int from tests.audited_rpcs where rpc in ('assign_role', 'end_role', 'create_special_assignment', 'revoke_special_assignment',
   'create_position_mapping', 'update_position_mapping', 'delete_position_mapping', 'registry_import_discard', 'resolve_registry_exception', 'ignore_registry_exception')), 10,
  'every single-row audited admin RPC is registered in tests.audited_rpcs');
select is((select count(*)::int from internal.require_audit_registry where table_name in ('public.registry_imports'::regclass, 'public.registry_exceptions'::regclass, 'public.registry_chapter_codes'::regclass)), 3, 'the three registry tables are audit-guarded');
select is((select count(*)::int from app.audit_actions where code in ('sync.validated', 'sync.failed', 'sync.discarded')), 3, 'the three new sync audit actions exist');

-- ---- every foreign key of the admin tables has an index ----------------------------------------------------------------------
select is((select string_agg(c.conrelid::regclass || '.' || c.conname, ', ')
             from pg_constraint c
            where c.contype = 'f' and c.conrelid in ('public.registry_imports'::regclass, 'public.registry_import_rows'::regclass, 'public.registry_chapter_codes'::regclass,
                  'public.registry_people'::regclass, 'public.registry_import_changes'::regclass, 'public.registry_exceptions'::regclass)
              and not exists (select 1 from pg_index i where i.indrelid = c.conrelid and i.indisvalid
                                and (i.indkey::int2[])[0:cardinality(c.conkey) - 1] = c.conkey)), null, 'every foreign key of the admin tables is indexed');
select is((select count(*)::int from pg_class where relname like 'registry\_%' and relkind = 'r' and relnamespace = 'public'::regnamespace and not relforcerowsecurity), 0, 'every registry table forces row level security');
select is((select count(*)::int from pg_policies where schemaname = 'public' and tablename like 'registry\_%' and cmd <> 'SELECT'), 0, 'the registry tables have no write policy');
select is((select count(*)::int from pg_policies where schemaname = 'public' and tablename = 'registry_import_rows'), 0, 'registry_import_rows has no policy');

select * from finish();
rollback;
