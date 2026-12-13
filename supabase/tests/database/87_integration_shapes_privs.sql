-- Integration (M3.7), shapes and privileges: the key sets of the translation task, the view columns, column
-- grants, the search_path and grants of every function of band 90, no bare now(), indexed foreign keys,
-- catalogue permission literals, the audited-RPC registrations and the i18n literals the band emits.
begin;
select plan(38);

select tests.set_now('2026-05-30T00:00:00Z');
select tests.integration_fixtures();
select tests.set_now('2026-06-01T00:00:00Z');

create function pg_temp.call(p text, q text) returns jsonb language sql as $$
  select tests.rows_as(p, format('select (%s) as r', q)) -> 0 -> 'r'
$$;
create temp table band_fns on commit drop as
  select p.oid, n.nspname as sch, p.proname, p.prosecdef, p.proconfig, p.prosrc, p.proacl
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where (n.nspname, p.proname) in (
     ('internal', 'translation_state_rank'), ('internal', 'translation_ctx'), ('internal', 'translation_entities'), ('internal', 'translation_can'),
     ('internal', 'translation_visible'), ('internal', 'translation_touch'), ('internal', 'translation_task_of'), ('internal', 'translation_task'),
     ('internal', 'translation_audit'), ('internal', 'translation_replay'), ('internal', 'translation_entity_exists'),
     ('internal', 'translation_mirror_post'), ('internal', 'translation_mirror_event'), ('internal', 'translation_mirror_resource'),
     ('internal', 'translation_reviews_cleanup'),
     ('app', 'can_translate_entity'), ('app', 'can_see_translation_entity'),
     ('public', 'list_translation_tasks'), ('public', 'update_translation'), ('public', 'mark_translation_reviewed'), ('public', 'chapter_summaries'));

-- ---- shapes ------------------------------------------------------------------------------------------------------------------------------------
select is(tests.keys(pg_temp.call('u-s12', $$ public.list_translation_tasks('{"search":"90000000-0000-4000-8000-000000000001"}') $$) -> 'items' -> 0),
  array['chapterId', 'entityId', 'entityType', 'id', 'locales', 'sourceLocale', 'title', 'updatedAt'], 'list_translation_tasks items carry the TranslationTask keys');
select is(tests.keys(pg_temp.call('u-s12', $$ public.update_translation('announcement', '90000000-0000-4000-8000-000000000005', 'en', '{"title":"TR public post","summary":"Summary of the public post","body":"Body of the public post"}') $$)),
  array['chapterId', 'entityId', 'entityType', 'id', 'locales', 'sourceLocale', 'title', 'updatedAt'], 'update_translation returns the TranslationTask keys');
select is(tests.keys(pg_temp.call('u-s12', $$ public.mark_translation_reviewed('announcement', '90000000-0000-4000-8000-000000000005', 'en') $$)),
  array['chapterId', 'entityId', 'entityType', 'id', 'locales', 'sourceLocale', 'title', 'updatedAt'], 'mark_translation_reviewed returns the TranslationTask keys');
select is(tests.keys(pg_temp.call('u-s12', $$ public.list_translation_tasks('{}') $$)), array['items', 'total'], 'the queue is {items, total}');
select is(tests.keys(pg_temp.call('u-s12', $$ public.chapter_summaries() $$) -> 'items' -> 0),
  array['activeMemberCount', 'chapterId', 'lastActivityAt', 'leaderCount', 'memberCount', 'name', 'pendingApprovalCount', 'publishedAnnouncementCount30d', 'status', 'upcomingEventCount'], 'chapter_summaries items carry the ChapterSummary keys');
select is(tests.keys(pg_temp.call('u-s12', $$ public.list_translation_tasks('{"search":"90000000-0000-4000-8000-000000000001"}') $$) -> 'items' -> 0 -> 'locales'), array['bg', 'en'], 'locales is {en, bg}');
select is(tests.keys(pg_temp.call('u-s12', $$ public.list_translation_tasks('{"search":"90000000-0000-4000-8000-000000000001"}') $$) -> 'items' -> 0 -> 'title'), array['bg', 'en'], 'title is {en, bg}');
select is((select array_agg(column_name::text order by ordinal_position) from information_schema.columns where table_schema = 'public' and table_name = 'translation_reviews_v'),
  array['entity_type', 'entity_id', 'locale', 'state', 'updated_at', 'reviewed_by', 'reviewed_at'], 'translation_reviews_v has the seven granted columns');
select is((select reloptions from pg_class where oid = 'public.translation_reviews_v'::regclass), array['security_invoker=true'], 'the view is security_invoker');
select is((select count(*)::int from pg_depend d join pg_rewrite r on r.oid = d.objid where r.ev_class = 'public.translation_reviews_v'::regclass and d.refclassid = 'pg_proc'::regclass), 0, 'the view calls no function (no internal.* reference)');

-- ---- column grants and RLS -------------------------------------------------------------------------------------------------------------------------
select ok(not has_column_privilege('authenticated', 'public.translation_reviews', 'last_editor', 'select'), 'last_editor is not selectable by authenticated');
select ok(not has_column_privilege('authenticated', 'public.translation_reviews', 'created_at', 'select'), 'created_at is not selectable by authenticated');
select ok(has_column_privilege('authenticated', 'public.translation_reviews', 'reviewed_by', 'select'), 'reviewed_by is selectable');
select is((select count(*)::int from information_schema.role_table_grants where grantee in ('anon', 'public') and table_schema = 'public' and table_name in ('translation_reviews', 'translation_reviews_v')), 0, 'anon holds no privilege on the ledger or its view');
select is((select count(*)::int from information_schema.role_table_grants where grantee in ('authenticated', 'service_role') and table_schema = 'public' and table_name = 'translation_reviews' and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')), 0, 'no role has a write grant on the ledger');
select ok((select relrowsecurity and relforcerowsecurity from pg_class where oid = 'public.translation_reviews'::regclass), 'row level security is enabled and forced');
select is((select count(*)::int from pg_policies where schemaname = 'public' and tablename = 'translation_reviews' and cmd <> 'SELECT'), 0, 'the ledger has no write policy');
select is((select count(*)::int from pg_policies where schemaname = 'public' and tablename = 'translation_reviews'), 1, 'the ledger has exactly one policy');
select is((select obj_description('public.translation_reviews'::regclass, 'pg_class')), 'PII', 'the table is commented PII');
select is((select string_agg(c.conname, ', ')
             from pg_constraint c
            where c.contype = 'f' and c.conrelid = 'public.translation_reviews'::regclass
              and not exists (select 1 from pg_index i where i.indrelid = c.conrelid and i.indisvalid and (i.indkey::int2[])[0:cardinality(c.conkey) - 1] = c.conkey)), null, 'every foreign key of the ledger is indexed');
select is((select count(*)::int from pg_constraint where conrelid = 'public.translation_reviews'::regclass and contype = 'f'), 2, 'the ledger has two foreign keys (editor and reviewer) and none on entity_id');

-- ---- functions --------------------------------------------------------------------------------------------------------------------------------------
select is((select count(*)::int from band_fns), 21, 'all 21 functions of the band exist');
select is((select count(*)::int from band_fns where not (proconfig @> array['search_path=""'])), 0, 'every function of the band sets search_path to the empty string');
select is((select count(*)::int from band_fns where sch = 'public' and (not prosecdef or not has_function_privilege('authenticated', oid, 'execute') or has_function_privilege('anon', oid, 'execute') or proacl is null
              or exists (select 1 from aclexplode(proacl) a where a.grantee = 0))), 0, 'the client RPCs are definer functions executable by authenticated and by neither anon nor public');
select is((select count(*)::int from band_fns where sch = 'internal' and (has_function_privilege('authenticated', oid, 'execute') or has_function_privilege('anon', oid, 'execute'))), 0, 'authenticated and anon cannot execute any internal.translation_* function or mirror function');
select is((select count(*)::int from band_fns where sch = 'app' and (not has_function_privilege('authenticated', oid, 'execute') or has_function_privilege('anon', oid, 'execute'))), 0, 'the app helpers are executable by authenticated, not by anon');
select ok(not (select prosecdef from band_fns where proname = 'can_see_translation_entity'), 'app.can_see_translation_entity is SECURITY INVOKER');
select ok((select prosecdef from band_fns where proname = 'can_translate_entity'), 'app.can_translate_entity is SECURITY DEFINER');
select is((select count(*)::int from band_fns where prosrc ~ '(^|[^.a-z_])now\(\)' or prosrc ~* 'current_date'), 0, 'no function of the band calls a bare now() or current_date');
select is((select count(*)::int from pg_trigger t join pg_proc p on p.oid = t.tgfoid join band_fns b on b.oid = p.oid where not t.tgisinternal), 8, 'the eight band triggers call band functions');
select is((select count(*)::int from pg_proc p where p.pronamespace in ('public'::regnamespace) and p.proname in ('list_translation_tasks', 'update_translation', 'mark_translation_reviewed', 'chapter_summaries')
             and exists (select 1 from unnest(coalesce(p.proargnames, '{}')) a where a in ('p_uid', 'p_actor', 'p_caller', 'p_viewer', 'p_as_user', 'uid'))), 0, 'no client RPC takes a caller uid');

-- permission literals
select is((select string_agg(distinct m[1], ', ') from band_fns f,
             lateral regexp_matches(f.prosrc, '(?:can_anywhere|holds_all_chapters|holds_national|chapters_for|translation_can)\(''([a-z_.]+)''', 'g') m
            where not exists (select 1 from app.permissions where code = m[1])), null, 'every permission literal of the band is in the catalogue');
select ok((select count(*) from band_fns f, lateral regexp_matches(f.prosrc, '(?:can_anywhere|holds_all_chapters|translation_can)\(''([a-z_.]+)''', 'g') m) >= 6, 'and the check sees the literals');

-- i18n literals
select is((select array_agg(k order by k) from (select distinct m[1] as k from band_fns f, lateral regexp_matches(f.prosrc, '''(integration\.[A-Za-z.]+)''', 'g') m) s),
  array['integration.errors.forbidden', 'integration.errors.invalidFields', 'integration.errors.invalidQuery', 'integration.errors.notFound', 'integration.errors.selfReview',
        'integration.errors.translationEntityMissing', 'integration.errors.unknownField'], 'the integration.* literals of the band equal the documented key list');

-- ---- audit registration ----------------------------------------------------------------------------------------------------------------------------
select is((select count(*)::int from tests.audited_rpcs where rpc in ('update_translation', 'mark_translation_reviewed')), 2, 'both write RPCs are registered in tests.audited_rpcs');
select is((select array_agg(action order by rpc) from tests.audited_rpcs where rpc in ('update_translation', 'mark_translation_reviewed')), array['translation.reviewed', 'translation.updated'], 'with their actions');
select is((select count(*)::int from app.audit_actions where code in ('translation.updated', 'translation.reviewed')), 2, 'both audit actions exist');
select is((select count(*)::int from tests.lint_allow where domain = 'integration'), 3, 'the three lint exceptions are registered under the integration domain');

select * from finish();
rollback;
