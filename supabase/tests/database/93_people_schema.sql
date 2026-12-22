-- People registry (M2d.1): schema invariants, privileges, the hidden national placeholder chapters and the
-- replaced functions. Synthetic data only; everything rolls back.
begin;
select plan(32);

create temp table people_tables (name text);
insert into people_tables values ('person_records'), ('person_restricted'), ('member_enrichment'), ('rollout_waves');
create temp table people_fns (sig text);
insert into people_fns values
  ('public.people_list(jsonb)'), ('public.person_get(uuid)'), ('public.person_restricted_get(uuid)'), ('public.enrichment_list(jsonb)'),
  ('public.chapter_people_list(uuid,jsonb)'), ('public.person_update(uuid,jsonb,uuid)'), ('public.person_set_wave(uuid[],smallint,uuid)'),
  ('public.waves_list()'), ('public.wave_preview(smallint,jsonb)'), ('public.wave_close(smallint,uuid)'),
  ('public.claim_mine()'), ('public.claim_confirm(jsonb,uuid)'), ('public.claim_set_step(text)'),
  ('public.minor_review_list()'), ('public.minor_review_decide(uuid,text,text,uuid)'), ('public.parent_link_add(uuid,uuid,uuid)'),
  ('public.parent_consent_give(uuid,uuid)'), ('public.enrichment_mine()'), ('public.enrichment_submit(jsonb)'), ('public.enrichment_skip()');
create temp table people_service_fns (sig text);
insert into people_service_fns values
  ('public.service_person_import(jsonb,uuid,uuid)'), ('public.service_wave_claim_batch(smallint,uuid,jsonb,uuid)'),
  ('public.service_senior_transition_run(timestamptz)');

-- tables
select is_empty($$ select t.name from people_tables t join pg_class c on c.relname = t.name and c.relnamespace = 'public'::regnamespace
  where not (c.relrowsecurity and c.relforcerowsecurity) $$, 'every people table has RLS enabled and forced');
select is_empty($$ select t.name from people_tables t where not exists (select 1 from information_schema.columns c
  where c.table_schema = 'public' and c.table_name = t.name and c.column_name = 'is_fictional') $$, 'every people table has is_fictional');
select is_empty($$ select t.name || ':' || p from people_tables t, unnest(array['insert', 'update', 'delete', 'truncate']) p
  where has_table_privilege('authenticated', 'public.' || t.name, p) or has_table_privilege('anon', 'public.' || t.name, p) $$,
  'no people table has a write grant to anon or authenticated');
select is_empty($$ select t.name from people_tables t where has_table_privilege('authenticated', 'public.' || t.name, 'select')
  or has_table_privilege('anon', 'public.' || t.name, 'select') or has_table_privilege('service_role', 'public.' || t.name, 'select') $$,
  'no people table is readable by anon, authenticated or service_role: the definer RPCs are the only door');
select is(has_any_column_privilege('authenticated', 'public.person_restricted', 'select'), false, 'person_restricted has no grant at all');
select is(has_column_privilege('authenticated', 'public.invitations', 'person_id', 'select'), false, 'invitations.person_id is not selectable');
select is(has_column_privilege('authenticated', 'public.invitations', 'kind', 'select'), false, 'invitations.kind is not selectable');
select is(has_column_privilege('authenticated', 'public.signup_drafts', 'parent_email', 'select'), false, 'signup_drafts.parent_email is not selectable');
select is(has_column_privilege('authenticated', 'public.member_consents', 'batch_id', 'select'), false, 'member_consents.batch_id is not selectable');

-- functions
select is_empty($$ select sig from (select sig from people_fns union all select sig from people_service_fns) f
  where has_function_privilege('public'::name, sig::regprocedure, 'execute') or has_function_privilege('anon', sig::regprocedure, 'execute') $$,
  'no M2d function is executable by PUBLIC or anon');
select is_empty($$ select sig from people_fns f where not has_function_privilege('authenticated', f.sig::regprocedure, 'execute') $$,
  'every member-facing M2d function executes for authenticated');
select is((select array_agg(sig order by sig) from people_service_fns f where has_function_privilege('service_role', f.sig::regprocedure, 'execute')
              and not has_function_privilege('authenticated', f.sig::regprocedure, 'execute')),
  (select array_agg(sig order by sig) from people_service_fns), 'the three service functions execute for service_role only');
select is((select array_agg(replace(name, 'public.', '') order by name) from tests.lint_allow where kind = 'service_function' and domain = 'people'),
  array['service_person_import', 'service_senior_transition_run', 'service_wave_claim_batch'], 'the allow rows match');
select is_empty($$ select sig from (select sig from people_fns union all select sig from people_service_fns) f join pg_proc p on p.oid = f.sig::regprocedure
  where p.prosecdef <> true or not coalesce(array_to_string(p.proconfig, ',') like '%search_path=""%', false) $$,
  'every M2d function is a definer function with search_path set to the empty path');
select is_empty($$ select p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace
  and p.proname in ('invitation_preview', 'signup_start', 'signup_finalize', 'invitation_list', 'invitation_revoke', 'invitation_resend', 'chapter_list', 'signup_options')
  and (p.prosecdef <> true or not coalesce(array_to_string(p.proconfig, ',') like '%search_path=""%', false)) $$,
  'the replaced public functions stay definer functions with a pinned search_path');
select is_empty($$ select p.proname from pg_proc p where p.pronamespace = 'internal'::regnamespace
  and p.proname in ('onboarding_insights_raw', 'person_claim_apply', 'senior_transition_run')
  and (p.prosecdef <> true or not coalesce(array_to_string(p.proconfig, ',') like '%search_path=""%', false)) $$,
  'the replaced and new internal functions are definer functions with a pinned search_path');

-- columns and constraints
select is((select data_type from information_schema.columns where table_name = 'person_records' and column_name = 'email'), 'USER-DEFINED', 'the e-mail column is citext');
select throws_ok($$ insert into public.person_records (import_key, first_name_en, last_name_en, member_type, chapter_id, source, dem_id)
  values ('schema-1', 'Test', 'Person', 'active', 'c0a00000-0000-4000-8000-000000000001', 'manual', 'x') $$, '23514', null, 'a malformed DeM ID is refused');
insert into public.person_records (import_key, first_name_en, last_name_en, member_type, chapter_id, source, dem_id, is_fictional)
  values ('schema-2', 'Test', 'Person', 'active', 'c0a00000-0000-4000-8000-000000000001', 'manual', 'DEM-S-0001', true);
select throws_ok($$ insert into public.person_records (import_key, first_name_en, last_name_en, member_type, chapter_id, source, dem_id)
  values ('schema-3', 'Test', 'Other', 'active', 'c0a00000-0000-4000-8000-000000000001', 'manual', 'dem-s-0001') $$, '23505', null, 'a DeM ID is unique (case-insensitive)');
select lives_ok($$ insert into public.person_records (import_key, first_name_en, last_name_en, member_type, chapter_id, source, is_fictional)
  values ('schema-4', 'Test', 'NoId', 'active', 'c0a00000-0000-4000-8000-000000000001', 'manual', true), ('schema-5', 'Test', 'NoId2', 'active', 'c0a00000-0000-4000-8000-000000000001', 'manual', true) $$,
  'two people without a DeM ID are allowed (null is never unique-checked)');
select throws_ok($$ insert into public.person_records (import_key, first_name_en, last_name_en, member_type, chapter_id, source)
  values ('schema-2', 'Test', 'Dup', 'active', 'c0a00000-0000-4000-8000-000000000001', 'manual') $$, '23505', null, 'the import key is unique');
select throws_ok($$ insert into public.person_records (import_key, first_name_en, last_name_en, member_type, chapter_id, source)
  values ('schema-6', 'Test', 'Parent', 'parent', 'c0a00000-0000-4000-8000-000000000001', 'manual') $$, '23514', null, 'a parent is never a person record');
select throws_ok($$ insert into public.member_enrichment (user_id, interests_text) values (tests.uid('u-member'), 'too short') $$, '23514', null, 'an enrichment answer under 50 characters is refused');
select is((select count(*)::int from public.rollout_waves), 3, 'three rollout waves exist');
select is((select status from public.rollout_waves where wave = 1), 'planned', 'a wave starts planned');

-- the hidden national placeholders
select is((select array_agg(slug || ':' || kind order by slug) from public.chapters where kind <> 'chapter'),
  array['bulgaria-chapter-at-large:at_large', 'bulgaria-jurisdiction:national_staff', 'bulgaria-priory-at-large:at_large'], 'three placeholder chapters exist');
select is((select array_agg(rc.code order by rc.code) from public.registry_chapter_codes rc join public.chapters c on c.id = rc.chapter_id where c.kind <> 'chapter'),
  array['066000', '066998', '066999'], 'the placeholders have their registry codes');
select is((select count(*)::int from public.chapter_details d join public.chapters c on c.id = d.chapter_id where c.kind <> 'chapter'), 0, 'no placeholder has a details row');
select is(jsonb_array_length(tests.rows_as('anon', 'select public.signup_options() as r') -> 0 -> 'r' -> 'chapters'), 4, 'signup_options hides the placeholders');
select is((select count(*)::int from public.public_chapters where id in (select id from public.chapters where kind <> 'chapter')), 0, 'public_chapters hides the placeholders');
select is(jsonb_array_length(tests.rows_as('u-admin', 'select public.chapter_list() as r') -> 0 -> 'r'), (select count(*)::int from public.chapters where kind = 'chapter'), 'chapter_list hides the placeholders');
select is((select count(*)::int from jsonb_array_elements(tests.rows_as('u-admin', 'select public.chapter_summaries() as r') -> 0 -> 'r' -> 'items')),
  (select count(*)::int from public.chapters where kind = 'chapter'), 'chapter_summaries counts the real chapters only');

select * from finish();
rollback;
