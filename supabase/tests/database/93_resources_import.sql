-- Library import (migration 20260101930420): service_resource_import and resources.import_key.
-- Create, idempotent re-run, update, ritual and path rules, one audit row per changed resource, refusals.
begin;
select plan(26);
select tests.set_now('2026-12-24 09:00:00+00');

create function pg_temp.err(q text) returns text language plpgsql as $$
declare v_state text; v_msg text;
begin
  perform tests.as_service();
  begin
    execute q;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    perform tests.reset();
    return v_state || '|' || v_msg;
  end;
  perform tests.reset();
  return 'no error';
end $$;
create function pg_temp.imp(p jsonb, actor text default 'u-admin') returns jsonb language sql as $$
  select tests.rows_as('service', format('select public.service_resource_import(%L::jsonb, %L::uuid) as r', p, tests.uid(actor))) -> 0 -> 'r'
$$;
create function pg_temp.rid(n int) returns text language sql as $$ select 'f2000000-0000-4000-8000-00000000000' || n $$;
-- one manifest row; the path is the one the script builds (sha-256 of 'a' x 64 stands in for the real digest)
create function pg_temp.it(n int, over jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('id', pg_temp.rid(n), 'importKey', 'lib-' || n, 'titleBg', 'Измислен документ ' || n, 'titleEn', 'Fictional document ' || n,
    'descriptionBg', 'Измислено описание.', 'descriptionEn', 'Fictional description.', 'category', 'forms', 'language', 'both',
    'visibility', 'all_members', 'version', '1.0', 'fileName', 'fictional-' || n || '.pdf', 'fileType', 'pdf', 'fileSize', 1000,
    'checksum', repeat('a', 64), 'path', 'national/' || pg_temp.rid(n) || '/aaaaaaaaaaaaaaaa.pdf') || over
$$;
create function pg_temp.put(path text, size bigint, mime text default 'application/pdf') returns void language sql as $$
  insert into storage.objects (bucket_id, name, metadata) values ('resources', path, jsonb_build_object('size', size, 'mimetype', mime))
$$;
create function pg_temp.pay(items jsonb) returns jsonb language sql as $$ select jsonb_build_object('resources', items) $$;
create function pg_temp.call(items jsonb, actor text default 'u-admin') returns text language sql as $$
  select format('select public.service_resource_import(%L::jsonb, %L::uuid)', pg_temp.pay(items), tests.uid(actor))
$$;

select pg_temp.put('national/' || pg_temp.rid(1) || '/aaaaaaaaaaaaaaaa.pdf', 1000);
select pg_temp.put('national/' || pg_temp.rid(2) || '/aaaaaaaaaaaaaaaa.docx', 2000,
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
select pg_temp.put('national/' || pg_temp.rid(3) || '/aaaaaaaaaaaaaaaa.docx', 500,
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
create temp table audit_mark as select coalesce(max(seq), 0) as seq from public.audit_log;
create temp table notif_before as select count(*) as n from public.notifications;

-- schema
select has_column('public', 'resources', 'import_key', 'resources.import_key exists');
select is(has_column_privilege('authenticated', 'public.resources', 'import_key', 'SELECT'), false, 'authenticated cannot read import_key');
select is(has_function_privilege('authenticated', 'public.service_resource_import(jsonb, uuid, uuid)', 'execute'), false, 'authenticated cannot execute service_resource_import');
select is(has_function_privilege('service_role', 'public.service_resource_import(jsonb, uuid, uuid)', 'execute'), true, 'service_role can execute service_resource_import');
select is((select 'resource.imported' = any (allowed_actions) from internal.require_audit_registry where table_name = 'public.resources'::regclass), true, 'the resources guard accepts resource.imported');
select is((select 'resource.created' = any (allowed_actions) from internal.require_audit_registry where table_name = 'public.resources'::regclass), true, 'and keeps the earlier actions');

-- create: a PDF and a DOCX
create temp table imp1 as select pg_temp.imp(pg_temp.pay(jsonb_build_array(
  pg_temp.it(1),
  pg_temp.it(2, jsonb_build_object('fileType', 'docx', 'fileName', 'fictional-2.docx', 'fileSize', 2000, 'category', 'meetings',
    'language', 'bg', 'visibility', 'leadership', 'version', '2.1', 'titleEn', '', 'descriptionEn', '',
    'path', 'national/' || pg_temp.rid(2) || '/aaaaaaaaaaaaaaaa.docx'))))) as r;
select is((select r from imp1), '{"created":2,"updated":0,"unchanged":0}'::jsonb, 'two resources are created');
select is((select category || '|' || language || '|' || file_type || '|' || file_size || '|' || content_type || '|' || visibility || '|' || status from public.resources where import_key = 'lib-1'),
  'forms|both|pdf|1000|application/pdf|all_members|active', 'the national PDF is stored with size and type read from storage');
select is((select coalesce(chapter_id::text, 'national') || '|' || version || '|' || visibility || '|' || translation_status_en from public.resources where import_key = 'lib-2'),
  'national|2.1|leadership|missing', 'the resource is national and a missing English text is marked missing');
select is((select translation_status_en || '|' || translation_status_bg from public.resources where import_key = 'lib-1'), 'needs_review|needs_review', 'full text in both languages needs review');
select is((select uploaded_by::text || '|' || checksum_sha256 || '|' || storage_bucket from public.resources where import_key = 'lib-1'),
  tests.uid('u-admin')::text || '|' || repeat('a', 64) || '|resources', 'the actor, the checksum and the bucket are stored');
select is((select count(*)::int from public.resource_download_counts where resource_id = pg_temp.rid(1)::uuid), 1, 'the download counter row exists');
select is((select count(*)::int from public.audit_log l where l.seq > (select seq from audit_mark) and l.action = 'resource.imported'), 2, 'one audit row per created resource');
select is((select count(*)::int from public.notifications), (select n::int from notif_before), 'no notification is created');

-- idempotent
create temp table imp2 as select pg_temp.imp(pg_temp.pay(jsonb_build_array(
  pg_temp.it(1),
  pg_temp.it(2, jsonb_build_object('fileType', 'docx', 'fileName', 'fictional-2.docx', 'fileSize', 2000, 'category', 'meetings',
    'language', 'bg', 'visibility', 'leadership', 'version', '2.1', 'titleEn', '', 'descriptionEn', '',
    'path', 'national/' || pg_temp.rid(2) || '/aaaaaaaaaaaaaaaa.docx'))))) as r;
select is((select r from imp2), '{"created":0,"updated":0,"unchanged":2}'::jsonb, 'a re-run is all unchanged');
select is((select count(*)::int from public.audit_log l where l.seq > (select seq from audit_mark) and l.action = 'resource.imported'), 2, 'an unchanged run writes no audit row');
select is((select count(*)::int from public.resources where import_key like 'lib-%'), 2, 'no duplicate resource');

-- update
create temp table imp3 as select pg_temp.imp(pg_temp.pay(jsonb_build_array(pg_temp.it(1, '{"titleEn":"Fictional document, second edition","version":"1.1"}')))) as r;
select is((select r from imp3), '{"created":0,"updated":1,"unchanged":0}'::jsonb, 'a changed title and version update the resource');
select is((select title_en || '|' || version from public.resources where import_key = 'lib-1'), 'Fictional document, second edition|1.1', 'the changes are stored');
select is((select count(*)::int from public.audit_log l where l.seq > (select seq from audit_mark) and l.action = 'resource.imported'), 3, 'the update writes one more audit row');

-- refusals
select is(pg_temp.err(pg_temp.call(jsonb_build_array(pg_temp.it(5)), 'u-officer')), 'PT403|dbCore.errors.forbidden', 'a chapter secretary as actor is refused');
select is(pg_temp.err(pg_temp.call(jsonb_build_array(pg_temp.it(3, '{"category":"rituals","fileType":"docx","fileName":"fictional-3.docx","fileSize":500,"path":"national/f2000000-0000-4000-8000-000000000003/aaaaaaaaaaaaaaaa.docx"}')))),
  'PT422|dbCore.errors.invalidInput', 'a ritual that is not a PDF is refused');
select is(pg_temp.err(pg_temp.call(jsonb_build_array(pg_temp.it(5, '{"path":"national/elsewhere/aaaaaaaaaaaaaaaa.pdf"}')))),
  'PT422|dbCore.errors.invalidInput', 'a path of the wrong shape is refused');
select is(pg_temp.err(pg_temp.call(jsonb_build_array(pg_temp.it(5)))), 'PT422|resourcesDb.errors.fileMissing', 'a row without its uploaded object is refused');
select is(pg_temp.err(pg_temp.call(jsonb_build_array(pg_temp.it(1, '{"fileSize":999}')))), 'PT422|resourcesDb.errors.fileSizeMismatch', 'a size that disagrees with the stored object is refused');
select is((select count(*)::int from public.resources where import_key in ('lib-3', 'lib-5')), 0, 'no refused resource is stored');

select * from finish();
