-- Ritual upload rule (M4a.2): category rituals can be created, or moved into, only by a holder of resource.upload
-- at national scope. The golden table (supabase/fixtures/ritual-rule.golden.json, embedded below and kept equal by
-- supabase/tools/ritual-rule-golden.test.ts) is run row by row against create_resource and update_resource; the
-- mock test of M4a.8 runs the same rows against assertRitualRule.
begin;
select plan(64);

select tests.set_now('2026-06-01 12:30:00+00');

create function pg_temp.err(p text, q text) returns text language plpgsql as $$
declare v_state text; v_msg text; v_hint text;
begin
  perform tests.as_persona(p);
  begin
    execute q;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text, v_hint = pg_exception_hint;
    perform tests.reset();
    return v_state || '|' || v_msg || '|' || coalesce(v_hint, '');
  end;
  perform tests.reset();
  return 'no error';
end $$;
create function pg_temp.reserve(p text, ch uuid, fname text, ft text, size bigint) returns jsonb language sql as $$
  select tests.rows_as(p, format('select public.begin_resource_upload(%L, %L, %L, %s) as r', ch, fname, ft, size)) -> 0 -> 'r'
$$;
create function pg_temp.put(j jsonb, p text, size bigint, mime text default 'application/pdf') returns void language sql as $$
  insert into storage.objects (bucket_id, name, owner, owner_id, metadata)
  values ('resources', j ->> 'path', tests.uid(p), tests.uid(p)::text, jsonb_build_object('size', size, 'mimetype', mime))
$$;
create function pg_temp.input(title_en text, ch uuid, ver text default '1.0', cat text default 'forms', vis text default 'all_members') returns jsonb language sql as $$
  select jsonb_build_object(
    'translations', jsonb_build_object('en', jsonb_build_object('title', title_en, 'description', 'Fictional description.'),
                                       'bg', jsonb_build_object('title', 'Заглавие: ' || title_en, 'description', 'Измислено описание.')),
    'category', cat, 'language', 'both', 'version', ver, 'chapterId', ch, 'visibility', vis)
$$;
create function pg_temp.audits(action text, entity uuid) returns int language sql as $$
  select count(*)::int from public.audit_log where action = $1 and entity_id = $2::text
$$;
create function pg_temp.totals() returns text language sql as $$
  select (select count(*) from public.resources) || '/' || (select count(*) from public.audit_log) || '/' || (select count(*) from public.notifications)
$$;
-- a resource row written directly by the test owner (all fixtures are written up front, with the commit-time audit guard off)
create function pg_temp.mkres(p_id uuid, p_chapter uuid, p_cat text, p_by text) returns uuid language plpgsql as $$
begin
  insert into public.resources (id, title_en, title_bg, description_en, description_bg, translation_status_en, translation_status_bg,
    category, language, file_type, file_name, file_size, content_type, version, chapter_id, visibility, status,
    storage_path, uploaded_by, created_at, updated_at)
  values (p_id, 'Fixture ' || p_id, 'Образец ' || p_id, 'Fictional description.', 'Измислено описание.', 'reviewed', 'reviewed',
    p_cat, 'both', 'pdf', 'fixture.pdf', 10, 'application/pdf', '1.0', p_chapter, 'all_members', 'active',
    'fixture/' || p_id, tests.uid(p_by), internal.now(), internal.now());
  insert into public.resource_download_counts (resource_id) values (p_id);
  return p_id;
end $$;

-- the synthetic persona: resource.upload at chapter scope in two chapters (x-multi holds it in ch-1 only)
alter table public.members disable trigger require_audit;
alter table public.role_assignments disable trigger require_audit;
insert into auth.users (id, email) values (tests.uid('x-multi-uploader'), 'x-multi-uploader@example.org');
insert into public.members (user_id, username, first_name_en, first_name_bg, last_name_en, last_name_bg, display_name_en, display_name_bg,
                            member_type, status, chapter_id, is_fictional)
values (tests.uid('x-multi-uploader'), 'x-multi-uploader', 'Test', 'Тест', 'Multi', 'Мулти', 'Test Multi', 'Тест Мулти', 'active', 'active',
        'c0a00000-0000-4000-8000-000000000001', true);
insert into public.role_assignments (user_id, role, scope_level, chapter_ids, source)
values (tests.uid('x-multi-uploader'), 'ch_sec', 'multi_chapter', array['c0a00000-0000-4000-8000-000000000001', 'c0a00000-0000-4000-8000-000000000002']::uuid[], 'manual');
alter table public.members enable trigger require_audit;
alter table public.role_assignments enable trigger require_audit;

create temp table k on commit drop as select 'c0a00000-0000-4000-8000-000000000001'::uuid as ch1, 'c0a00000-0000-4000-8000-000000000002'::uuid as ch2;
grant select on k to public;

-- the golden table
create temp table golden on commit drop as
select (r.ord)::int as ord, r.v ->> 'persona' as persona, r.v ->> 'case' as kase, r.v ->> 'expected' as expected
  from jsonb_array_elements($golden$[{"persona":"u-officer","case":"createRituals","expected":"refused"},{"persona":"u-officer","case":"createMeetings","expected":"allowed"},{"persona":"u-officer","case":"moveIntoRituals","expected":"refused"},{"persona":"u-officer","case":"moveToAnotherCategory","expected":"allowed"},{"persona":"u-officer","case":"editKeepingRituals","expected":"allowed"},{"persona":"u-advisor","case":"createRituals","expected":"refused"},{"persona":"u-advisor","case":"createMeetings","expected":"allowed"},{"persona":"u-advisor","case":"moveIntoRituals","expected":"refused"},{"persona":"u-advisor","case":"moveToAnotherCategory","expected":"allowed"},{"persona":"u-advisor","case":"editKeepingRituals","expected":"allowed"},{"persona":"x-multi-uploader","case":"createRituals","expected":"refused"},{"persona":"x-multi-uploader","case":"createMeetings","expected":"allowed"},{"persona":"x-multi-uploader","case":"moveIntoRituals","expected":"refused"},{"persona":"x-multi-uploader","case":"moveToAnotherCategory","expected":"allowed"},{"persona":"x-multi-uploader","case":"editKeepingRituals","expected":"allowed"},{"persona":"u-national-officer","case":"createRituals","expected":"allowed"},{"persona":"u-national-officer","case":"createMeetings","expected":"allowed"},{"persona":"u-national-officer","case":"moveIntoRituals","expected":"allowed"},{"persona":"u-national-officer","case":"moveToAnotherCategory","expected":"allowed"},{"persona":"u-national-officer","case":"editKeepingRituals","expected":"allowed"},{"persona":"x-nat-officer","case":"createRituals","expected":"allowed"},{"persona":"x-nat-officer","case":"createMeetings","expected":"allowed"},{"persona":"x-nat-officer","case":"moveIntoRituals","expected":"allowed"},{"persona":"x-nat-officer","case":"moveToAnotherCategory","expected":"allowed"},{"persona":"x-nat-officer","case":"editKeepingRituals","expected":"allowed"},{"persona":"u-admin","case":"createRituals","expected":"allowed"},{"persona":"u-admin","case":"createMeetings","expected":"allowed"},{"persona":"u-admin","case":"moveIntoRituals","expected":"allowed"},{"persona":"u-admin","case":"moveToAnotherCategory","expected":"allowed"},{"persona":"u-admin","case":"editKeepingRituals","expected":"allowed"}]$golden$::jsonb) with ordinality r(v, ord);
select is((select count(*)::int from golden), 30, 'the golden table has 30 rows (6 personas, 5 cases)');

-- fixtures for the update cases: one resource per golden row, in the persona's own scope, owned by the persona
alter table public.resources disable trigger require_audit;
select pg_temp.mkres(tests.uid('golden-row-' || g.ord),
  case when g.persona in ('u-national-officer', 'x-nat-officer', 'u-admin') then null else (select ch1 from k) end,
  case when g.kase = 'moveIntoRituals' then 'forms' else 'rituals' end, g.persona)
  from golden g where g.kase in ('moveIntoRituals', 'moveToAnotherCategory', 'editKeepingRituals');
select pg_temp.mkres(tests.uid('move-officer'), (select ch1 from k), 'forms', 'u-officer');
select pg_temp.mkres(tests.uid('move-national'), null, 'forms', 'x-nat-officer');
select pg_temp.mkres(tests.uid('ritual-officer'), (select ch1 from k), 'rituals', 'u-officer');
select pg_temp.mkres(tests.uid('ritual-multi'), (select ch1 from k), 'rituals', 'x-multi-uploader');
select pg_temp.mkres(tests.uid('ritual-national'), null, 'rituals', 'x-nat-officer');
alter table public.resources enable trigger require_audit;

-- runs one golden row and returns 'allowed', 'refused' (PT403 permission_denied) or the raw error
create function pg_temp.run_row(p text, c text, n int) returns text language plpgsql as $$
declare
  v_national boolean := p in ('u-national-officer', 'x-nat-officer', 'u-admin');
  v_ch uuid := case when v_national then null else 'c0a00000-0000-4000-8000-000000000001'::uuid end;
  v_up jsonb;
  v_res uuid;
  v_out text;
begin
  if c in ('createRituals', 'createMeetings') then
    v_up := pg_temp.reserve(p, v_ch, 'row' || n || '.pdf', 'pdf', 100);
    perform pg_temp.put(v_up, p, 100);
    v_out := pg_temp.err(p, format('select public.create_resource(%L, %L)', v_up ->> 'uploadId',
      pg_temp.input('Golden row ' || n, v_ch, '1.0', case when c = 'createRituals' then 'rituals' else 'meetings' end)));
  else
    v_res := tests.uid('golden-row-' || n);
    v_out := pg_temp.err(p, format('select public.update_resource(%L, %L)', v_res,
      pg_temp.input('Golden row ' || n, v_ch, '1.0',
        case c when 'moveIntoRituals' then 'rituals' when 'moveToAnotherCategory' then 'forms' else 'rituals' end)));
  end if;
  return case v_out when 'no error' then 'allowed' when 'PT403|dbCore.errors.forbidden|permission_denied' then 'refused' else v_out end;
end $$;
create temp table outcome on commit drop as
select g.ord, g.persona, g.kase, g.expected, pg_temp.run_row(g.persona, g.kase, g.ord) as actual from golden g order by g.ord;
select is(o.actual, o.expected, 'golden: ' || o.persona || ' / ' || o.kase) from outcome o order by o.ord;

-- a refused create leaves the reservation usable, writes nothing, audits nothing, notifies nobody
create temp table b1 on commit drop as select pg_temp.reserve('u-officer', (select ch1 from k), 'ritual.pdf', 'pdf', 650) as j;
select pg_temp.put((select j from b1), 'u-officer', 650);
create temp table before1 on commit drop as select pg_temp.totals() as t;
select is(pg_temp.err('u-officer', format('select public.create_resource(%L, %L)', (select j ->> 'uploadId' from b1),
  pg_temp.input('Chapter ritual', (select ch1 from k), '1.0', 'rituals'))), 'PT403|dbCore.errors.forbidden|permission_denied',
  'a chapter secretary cannot create a ritual: PT403 permission_denied');
select is(pg_temp.totals(), (select t from before1), 'a refused ritual writes no resource, no audit row and no notification');
select is((select consumed_at is null from public.resource_uploads where id = ((select j ->> 'uploadId' from b1))::uuid), true, 'the refused call leaves the reservation unconsumed');
select is((select count(*)::int from public.resources where title_en = 'Chapter ritual'), 0, 'no resources row exists for the refused ritual');
create temp table c1 on commit drop as
select tests.rows_as('u-officer', format('select public.create_resource(%L, %L) as r', (select j ->> 'uploadId' from b1),
  pg_temp.input('Chapter meeting from the same reservation', (select ch1 from k), '1.0', 'meetings'))) -> 0 -> 'r' as j;
select is((select j ->> 'category' from c1), 'meetings', 'the same reservation still creates a meetings resource');
select is(pg_temp.audits('resource.created', ((select j ->> 'id' from c1))::uuid), 1, 'the meetings resource has one resource.created audit row');

create temp table b2 on commit drop as select pg_temp.reserve('u-advisor', (select ch1 from k), 'ritual2.pdf', 'pdf', 660) as j;
select pg_temp.put((select j from b2), 'u-advisor', 660);
select is(pg_temp.err('u-advisor', format('select public.create_resource(%L, %L)', (select j ->> 'uploadId' from b2),
  pg_temp.input('Chairman ritual', (select ch1 from k), '1.0', 'rituals'))), 'PT403|dbCore.errors.forbidden|permission_denied',
  'a chapter chairman cannot create a ritual either');
select is((select consumed_at is null from public.resource_uploads where id = ((select j ->> 'uploadId' from b2))::uuid), true, 'the chairman''s reservation stays unconsumed');

-- a national uploader creates a national ritual, with the usual audit row and notifications; a replay returns the stored row
create temp table b3 on commit drop as select pg_temp.reserve('x-nat-officer', null, 'national-ritual.pdf', 'pdf', 700) as j;
select pg_temp.put((select j from b3), 'x-nat-officer', 700);
create temp table c3 on commit drop as
select tests.rows_as('x-nat-officer', format('select public.create_resource(%L, %L, %L) as r', (select j ->> 'uploadId' from b3),
  pg_temp.input('National ritual', null, '1.0', 'rituals'), '00000000-0000-4000-8000-0000000000f1')) -> 0 -> 'r' as j;
select is((select j ->> 'category' from c3), 'rituals', 'a national uploader creates a national ritual');
select is((select j -> 'chapterId' from c3), 'null'::jsonb, 'the national ritual has no chapter');
select is(pg_temp.audits('resource.created', ((select j ->> 'id' from c3))::uuid), 1, 'the national ritual has exactly one resource.created audit row');
select ok((select count(*) from public.notifications where title -> 'params' ->> 'title' = 'National ritual') > 0, 'the national ritual notifies its audience');
select is(tests.rows_as('x-nat-officer', format('select public.create_resource(%L, %L, %L) as r', (select j ->> 'uploadId' from b3),
  pg_temp.input('National ritual', null, '1.0', 'rituals'), '00000000-0000-4000-8000-0000000000f1')) -> 0 -> 'r' ->> 'id', (select j ->> 'id' from c3),
  'a replayed request id returns the stored row');
select is(pg_temp.audits('resource.created', ((select j ->> 'id' from c3))::uuid), 1, 'the replay writes no second audit row');

-- update_resource: moving into rituals
create temp table before2 on commit drop as select pg_temp.totals() as t;
select is(pg_temp.err('u-officer', format('select public.update_resource(%L, %L)', tests.uid('move-officer'),
  pg_temp.input('Moved', (select ch1 from k), '1.0', 'rituals'))), 'PT403|dbCore.errors.forbidden|permission_denied',
  'a chapter uploader cannot move a chapter resource into rituals');
select is(pg_temp.totals(), (select t from before2), 'the refused move writes no audit row and no notification');
select is((select category from public.resources where id = tests.uid('move-officer')), 'forms', 'the refused move leaves the category');
select is(tests.rows_as('u-officer', format('select public.update_resource(%L, %L) as r', tests.uid('move-officer'),
  pg_temp.input('Moved to forms', (select ch1 from k), '1.1', 'forms'))) -> 0 -> 'r' ->> 'category', 'forms', 'the same persona can edit it keeping forms');
select is(tests.rows_as('u-officer', format('select public.update_resource(%L, %L) as r', tests.uid('move-officer'),
  pg_temp.input('Moved to meetings', (select ch1 from k), '1.2', 'meetings'))) -> 0 -> 'r' ->> 'category', 'meetings', 'the same persona can move it to another category');
select is(tests.rows_as('x-nat-officer', format('select public.update_resource(%L, %L) as r', tests.uid('move-national'),
  pg_temp.input('National moved', null, '1.1', 'rituals'))) -> 0 -> 'r' ->> 'category', 'rituals', 'a national uploader moves a resource into rituals');
select is(pg_temp.audits('resource.updated', tests.uid('move-national')), 1, 'the move writes one resource.updated row');
select is(pg_temp.err('x-nat-officer', format('select public.update_resource(%L, %L)', tests.uid('move-national'),
  pg_temp.input('National edited', null, '1.2', 'rituals'))), 'no error', 'an update of a ritual that keeps its category is unchanged');
select is(pg_temp.err('u-officer', format('select public.update_resource(%L, %L)', tests.uid('ritual-officer'),
  pg_temp.input('Chapter ritual edited', (select ch1 from k), '1.1', 'rituals'))), 'no error', 'a chapter uploader may edit a chapter ritual that stays a ritual');
select is(pg_temp.err('u-member', format('select public.update_resource(%L, %L)', tests.uid('move-officer'),
  pg_temp.input('x', (select ch1 from k), '1.0', 'rituals'))), 'PT403|dbCore.errors.forbidden|permission_denied', 'a member without resource.update still gets permission_denied');

-- update_resource: a file swap or a chapter change of a stored ritual is a national act too
create temp table sw1 on commit drop as select pg_temp.reserve('u-officer', (select ch1 from k), 'ritual-v2.pdf', 'pdf', 800) as j;
select pg_temp.put((select j from sw1), 'u-officer', 800);
select is(pg_temp.err('u-officer', format('select public.update_resource(%L, %L, %L)', tests.uid('ritual-officer'),
  pg_temp.input('Chapter ritual swapped', (select ch1 from k), '2.0', 'rituals'), (select j ->> 'uploadId' from sw1))),
  'PT403|dbCore.errors.forbidden|permission_denied', 'a chapter uploader cannot swap the file of a ritual');
select is((select consumed_at is null from public.resource_uploads where id = ((select j ->> 'uploadId' from sw1))::uuid), true,
  'the refused swap leaves the reservation unconsumed');
select is(pg_temp.err('x-multi-uploader', format('select public.update_resource(%L, %L)', tests.uid('ritual-multi'),
  pg_temp.input('Ritual moved', (select ch2 from k), '1.0', 'rituals'))),
  'PT403|dbCore.errors.forbidden|permission_denied', 'a chapter uploader cannot move a ritual to another chapter, even one they upload to');
select is((select chapter_id from public.resources where id = tests.uid('ritual-multi')), (select ch1 from k), 'the refused move leaves the chapter');
create temp table sw2 on commit drop as select pg_temp.reserve('x-nat-officer', null, 'national-ritual-v2.pdf', 'pdf', 810) as j;
select pg_temp.put((select j from sw2), 'x-nat-officer', 810);
select is(pg_temp.err('x-nat-officer', format('select public.update_resource(%L, %L, %L)', tests.uid('ritual-national'),
  pg_temp.input('National ritual v2', null, '2.0', 'rituals'), (select j ->> 'uploadId' from sw2))),
  'no error', 'a national uploader may swap the file of a ritual');

-- hygiene: both functions stay security definer with a pinned search_path and the same grants
select is((select count(*)::int from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('create_resource', 'update_resource')
            and p.prosecdef and array_to_string(p.proconfig, ',') like '%search_path=""%'), 2, 'both functions are security definer with search_path pinned');
select is((select count(*)::int from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('create_resource', 'update_resource')
            and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')), 2, 'both are executable by authenticated and not by anon');
select is((select count(*)::int from tests.audited_rpcs), 55, 'tests.audited_rpcs is unchanged (53 audited RPCs, plus the two per-person usage reads of M2g.1)');
select is(internal.audit_verify(), null, 'the audit chain is clean');

select * from finish();
rollback;
