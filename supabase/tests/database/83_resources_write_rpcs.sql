-- Resources: write privileges, begin_resource_upload, create_resource, update_resource, archive_resource and
-- restore_resource (audit, notifications, replay, state machine, validation, rollback).
begin;
select plan(107);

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
create function pg_temp.keys_c(j jsonb) returns text[] language sql immutable as $$
  select array_agg(k order by k collate "C") from jsonb_object_keys(j) k
$$;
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
create function pg_temp.got(title text, u text) returns int language sql as $$
  select count(*)::int from public.notifications where user_id = tests.uid(u) and title -> 'params' ->> 'title' = $1
$$;

-- ch-1 and ch-2
create temp table k on commit drop as select 'c0a00000-0000-4000-8000-000000000001'::uuid as ch1, 'c0a00000-0000-4000-8000-000000000002'::uuid as ch2;
grant select on k to public;

-- direct writes are impossible for every API role
select ok(tests.throws_code('u-admin', $$ insert into public.resources (title_en, category, language, file_type, file_name, file_size, content_type, version, storage_path, uploaded_by) values ('x', 'forms', 'en', 'pdf', 'x.pdf', 1, 'application/pdf', '1.0', 'p', tests.uid('u-admin')) $$, '42501'), 'u-admin cannot insert into resources');
select ok(tests.throws_code('u-officer', $$ update public.resources set title_en = 'x' $$, '42501'), 'u-officer cannot update resources');
select ok(tests.throws_code('u-admin', $$ delete from public.resources $$, '42501'), 'u-admin cannot delete resources');
select ok(tests.throws_code('u-officer', $$ insert into public.resource_uploads (uploaded_by, reserved_resource_id, storage_path, file_name, file_type, declared_size) values (tests.uid('u-officer'), gen_random_uuid(), 'x', 'x.pdf', 'pdf', 1) $$, '42501'), 'u-officer cannot insert into resource_uploads');
select ok(tests.throws_code('u-officer', $$ update public.resource_uploads set consumed_at = null $$, '42501'), 'u-officer cannot update resource_uploads');
select ok(tests.throws_code('u-admin', $$ insert into public.resource_download_log (resource_id, user_id) values (gen_random_uuid(), tests.uid('u-admin')) $$, '42501'), 'u-admin cannot insert into resource_download_log');
select ok(tests.throws_code('u-admin', $$ delete from public.resource_download_log $$, '42501'), 'u-admin cannot delete from resource_download_log');
select ok(tests.throws_code('u-officer', $$ update public.resource_download_counts set download_count = 0 $$, '42501'), 'u-officer cannot update the counters');
select ok(tests.throws_code('u-admin', $$ delete from public.resource_download_counts $$, '42501'), 'u-admin cannot delete counters');

-- begin_resource_upload
create temp table b1 on commit drop as select pg_temp.reserve('u-officer', (select ch1 from k), 'agenda.pdf', 'pdf', 5000) as j;
select is(pg_temp.keys_c((select j from b1)), array['bucket', 'expiresAt', 'path', 'uploadId'], 'begin_resource_upload returns uploadId, bucket, path and expiresAt');
select is((select j ->> 'bucket' from b1), 'resources', 'the bucket is resources');
select ok((select j ->> 'path' from b1) like 'chapter/c0a00000-0000-4000-8000-000000000001/%/%.pdf', 'a chapter path is chapter/<chapter>/<resource>/<upload>.<ext> and server-generated');
select is((select j ->> 'expiresAt' from b1), '2026-06-01T13:30:00.000Z', 'the reservation expires one hour after it was made');
select is(pg_temp.err('u-officer', 'select public.begin_resource_upload(null, ''a.pdf'', ''pdf'', 100)'), 'PT403|dbCore.errors.forbidden|permission_denied', 'a chapter secretary cannot reserve a national upload');
select is(pg_temp.err('u-s03', format('select public.begin_resource_upload(%L, ''a.pdf'', ''pdf'', 100)', (select ch1 from k))), 'PT403|dbCore.errors.forbidden|permission_denied', 'a junior councilor cannot upload');
select is(pg_temp.err('x-ch2-chairman', format('select public.begin_resource_upload(%L, ''a.pdf'', ''pdf'', 100)', (select ch1 from k))), 'PT403|dbCore.errors.forbidden|permission_denied', 'the ch-2 chairman cannot upload to ch-1');
create temp table b2 on commit drop as select pg_temp.reserve('u-national-officer', null, 'handbook.pdf', 'pdf', 8000) as j;
select ok((select j ->> 'path' from b2) like 'national/%/%.pdf', 'the national coordinator reserves a national path');
select is(pg_temp.err('u-national-officer', format('select public.begin_resource_upload(%L, ''a.pdf'', ''pdf'', 100)', (select ch2 from k))), 'PT403|dbCore.errors.forbidden|permission_denied', 'the national_only coordinator cannot upload to a chapter');
select is(pg_temp.err('u-officer', format('select public.begin_resource_upload(%L, ''a.pdf'', ''pdf'', 0)', (select ch1 from k))), 'PT422|validation.invalidNumber|', 'size 0 is refused');
select is(pg_temp.err('u-officer', format('select public.begin_resource_upload(%L, ''a.pdf'', ''pdf'', 524288001)', (select ch1 from k))), 'PT422|validation.invalidNumber|', 'a size over 500 MiB is refused');
select is(pg_temp.err('u-officer', format('select public.begin_resource_upload(%L, ''a/b.pdf'', ''pdf'', 10)', (select ch1 from k))), 'PT422|resourcesDb.errors.fileNameInvalid|', 'a file name with a slash is refused');
select is(pg_temp.err('u-officer', format('select public.begin_resource_upload(%L, ''a.exe'', ''exe'', 10)', (select ch1 from k))), 'PT422|validation.selectOption|', 'an unknown file type is refused');
select is(pg_temp.err('u-officer', 'select public.begin_resource_upload(gen_random_uuid(), ''a.pdf'', ''pdf'', 10)'), 'PT422|messages.validation.unknownChapter|', 'an unknown chapter is PT422');
-- create_resource: success, audit, notifications
select pg_temp.put((select j from b1), 'u-officer', 5000);
create temp table c1 on commit drop as
select tests.rows_as('u-officer', format('select public.create_resource(%L, %L, %L) as r', (select j ->> 'uploadId' from b1),
  pg_temp.input('Agenda from the tests', (select ch1 from k)), '00000000-0000-4000-8000-0000000000c1')) -> 0 -> 'r' as j;
select is(pg_temp.keys_c((select j from c1)), array['archivedAt', 'category', 'chapterId', 'chapterName', 'createdAt', 'downloadCount', 'fileName', 'fileSize', 'fileType', 'id', 'language',
  'status', 'translationStatus', 'translations', 'updatedAt', 'uploadedBy', 'uploader', 'version', 'visibility'], 'create_resource returns the ResourceView keys');
select is((select (j ->> 'downloadCount')::int from c1), 0, 'a new resource has no downloads');
select is((select j ->> 'fileName' from c1), 'agenda.pdf', 'the file name comes from the reservation');
select is((select (j ->> 'fileSize')::bigint from c1), 5000::bigint, 'the file size comes from storage.objects');
select is((select j ->> 'uploadedBy' from c1), tests.uid('u-officer')::text, 'uploaded_by is the caller');
select is(pg_temp.audits('resource.created', ((select j ->> 'id' from c1))::uuid), 1, 'exactly one resource.created audit row');
select is((select chapter_id from public.audit_log where action = 'resource.created' and entity_id = (select j ->> 'id' from c1)), (select ch1 from k), 'the audit row carries the chapter');
select is(pg_temp.keys_c((select metadata from public.audit_log where action = 'resource.created' and entity_id = (select j ->> 'id' from c1))), array['category', 'language', 'status', 'version'], 'the audit metadata holds only category, language, status and version');
select is((select summary ->> 'key' from public.audit_log where action = 'resource.created' and entity_id = (select j ->> 'id' from c1)), 'messages.audit.resourceCreated', 'the audit summary key is the existing one');
select is((select consumed_at is not null from public.resource_uploads where id = ((select j ->> 'uploadId' from b1))::uuid), true, 'the reservation is consumed');
select is((select count(*)::int from public.resource_download_counts where resource_id = ((select j ->> 'id' from c1))::uuid), 1, 'the counter row exists');
select is((select translation_status_en || '/' || translation_status_bg from public.resources where id = ((select j ->> 'id' from c1))::uuid) in ('reviewed/reviewed', 'needs_review/needs_review'), true, 'both translations are complete, so reviewed or needs_review');
select ok(pg_temp.got('Agenda from the tests', 'u-member') = 1 and pg_temp.got('Agenda from the tests', 'u-treasurer') = 1, 'ch-1 members are notified');
select ok(pg_temp.got('Agenda from the tests', 'u-p01') = 0 and pg_temp.got('Agenda from the tests', 'u-national-officer') = 0, 'ch-2 members are not notified');
select ok(pg_temp.got('Agenda from the tests', 'u-officer') = 0, 'the actor is not notified');
select ok(pg_temp.got('Agenda from the tests', 'u-s10') = 0 and pg_temp.got('Agenda from the tests', 'u-s11') = 0 and pg_temp.got('Agenda from the tests', 'x-expelled') = 0, 'suspended, pending and expelled members receive nothing');
select is((select link ->> 'to' from public.notifications where user_id = tests.uid('u-member') and title -> 'params' ->> 'title' = 'Agenda from the tests'), '/resources?q=Agenda%20from%20the%20tests', 'the notification links to the library search');
-- replay
select is(tests.rows_as('u-officer', format('select public.create_resource(%L, %L, %L) as r', (select j ->> 'uploadId' from b1),
  pg_temp.input('Agenda from the tests', (select ch1 from k)), '00000000-0000-4000-8000-0000000000c1')) -> 0 -> 'r' ->> 'id', (select j ->> 'id' from c1), 'a replay with the same request id returns the same resource');
select is(pg_temp.audits('resource.created', ((select j ->> 'id' from c1))::uuid), 1, 'a replay writes no second audit row');
select is(pg_temp.err('u-officer', format('select public.archive_resource(%L, %L)', (select j ->> 'id' from c1), '00000000-0000-4000-8000-0000000000c1')), 'PT409|dbCore.errors.requestIdReused|', 'the same request id for another action is PT409');
-- consumed, foreign, stale
select is(pg_temp.err('u-officer', format('select public.create_resource(%L, %L)', (select j ->> 'uploadId' from b1), pg_temp.input('Again', (select ch1 from k)))), 'PT404|dbCore.errors.notFound|', 'a consumed upload is PT404');
create temp table b3 on commit drop as select pg_temp.reserve('u-officer', (select ch1 from k), 'foreign.pdf', 'pdf', 700) as j;
select pg_temp.put((select j from b3), 'u-officer', 700);
select is(pg_temp.err('u-advisor', format('select public.create_resource(%L, %L)', (select j ->> 'uploadId' from b3), pg_temp.input('Foreign', (select ch1 from k)))), 'PT404|dbCore.errors.notFound|', 'another user''s upload is PT404');
select is(pg_temp.err('u-officer', format('select public.create_resource(%L, %L)', tests.uid('up-officer-old'), pg_temp.input('Old', (select ch1 from k)))), 'PT404|dbCore.errors.notFound|', 'a reservation older than an hour is PT404');
-- validation
create temp table b4 on commit drop as select pg_temp.reserve('u-officer', (select ch1 from k), 'nofile.pdf', 'pdf', 800) as j;
select is(pg_temp.err('u-officer', format('select public.create_resource(%L, %L)', (select j ->> 'uploadId' from b4), pg_temp.input('No object', (select ch1 from k)))), 'PT422|resourcesDb.errors.fileMissing|', 'a missing storage object is PT422');
select pg_temp.put((select j from b4), 'u-officer', 801);
select is(pg_temp.err('u-officer', format('select public.create_resource(%L, %L)', (select j ->> 'uploadId' from b4), pg_temp.input('Wrong size', (select ch1 from k)))), 'PT422|resourcesDb.errors.fileSizeMismatch|', 'a size that differs from the reservation is PT422');
create temp table b5 on commit drop as select pg_temp.reserve('u-officer', (select ch1 from k), 'mime.pdf', 'pdf', 900) as j;
select pg_temp.put((select j from b5), 'u-officer', 900, 'image/png');
select is(pg_temp.err('u-officer', format('select public.create_resource(%L, %L)', (select j ->> 'uploadId' from b5), pg_temp.input('Wrong type', (select ch1 from k)))), 'PT422|resourcesDb.errors.fileTypeMismatch|', 'a content type that does not fit the file type is PT422');
create temp table b6 on commit drop as select pg_temp.reserve('u-officer', (select ch1 from k), 'ok.pdf', 'pdf', 600) as j;
select pg_temp.put((select j from b6), 'u-officer', 600);
select is(pg_temp.err('u-officer', format('select public.create_resource(%L, %L)', (select j ->> 'uploadId' from b6), pg_temp.input('Bad version', (select ch1 from k), 'v2'))), 'PT422|messages.validation.versionFormat|', 'version v2 is PT422');
select is(pg_temp.err('u-officer', format('select public.create_resource(%L, %L)', (select j ->> 'uploadId' from b6), pg_temp.input('', (select ch1 from k)) #- '{translations,bg,title}')), 'PT422|messages.validation.titleInOneLanguage|', 'no title is PT422');
select is(pg_temp.err('u-officer', format('select public.create_resource(%L, %L)', (select j ->> 'uploadId' from b6), pg_temp.input('Other chapter', (select ch2 from k)))), 'PT422|messages.validation.unknownChapter|', 'a chapter that is not the upload''s chapter is PT422');
select is(pg_temp.err('u-officer', format('select public.create_resource(%L, %L)', (select j ->> 'uploadId' from b6), pg_temp.input('Wrong hint', (select ch1 from k)) || '{"fileName":"other.pdf"}')), 'PT422|resourcesDb.errors.fileHintMismatch|', 'a client file name that disagrees is PT422');
select is(pg_temp.err('u-officer', format('select public.create_resource(%L, %L)', (select j ->> 'uploadId' from b6), pg_temp.input('x', (select ch1 from k), '1.0', 'nope'))), 'PT422|validation.selectOption|', 'an unknown category is PT422');
-- rituals, leadership and national reach the right audiences
create temp table b7 on commit drop as select pg_temp.reserve('u-officer', (select ch1 from k), 'ritual.pdf', 'pdf', 650) as j;
select pg_temp.put((select j from b7), 'u-officer', 650);
select pg_temp.input('Ritual from the tests', (select ch1 from k), '0.1', 'rituals') as j \gset
select tests.rows_as('u-officer', format('select public.create_resource(%L, %L) as r', (select j ->> 'uploadId' from b7), :'j'));
select ok(pg_temp.got('Ritual from the tests', 'u-member') = 1 and pg_temp.got('Ritual from the tests', 'u-par1') = 1 and pg_temp.got('Ritual from the tests', 'u-s10') = 0, 'a ritual reaches ritual.read holders (members and parents) and no locked account');
create temp table b8 on commit drop as select pg_temp.reserve('u-officer', (select ch1 from k), 'lead.pdf', 'pdf', 660) as j;
select pg_temp.put((select j from b8), 'u-officer', 660);
select tests.rows_as('u-officer', format('select public.create_resource(%L, %L) as r', (select j ->> 'uploadId' from b8), pg_temp.input('Leadership from the tests', (select ch1 from k), '1.0', 'forms', 'leadership')));
select ok(pg_temp.got('Leadership from the tests', 'u-s01') = 1 and pg_temp.got('Leadership from the tests', 'u-member') = 0 and pg_temp.got('Leadership from the tests', 'u-treasurer') = 0 and pg_temp.got('Leadership from the tests', 'u-par1') = 0, 'a leadership resource reaches leadership only');
select pg_temp.put((select j from b2), 'u-national-officer', 8000);
create temp table c2 on commit drop as
select tests.rows_as('u-national-officer', format('select public.create_resource(%L, %L) as r', (select j ->> 'uploadId' from b2), pg_temp.input('National from the tests', null))) -> 0 -> 'r' as j;
select ok(pg_temp.got('National from the tests', 'u-member') = 1 and pg_temp.got('National from the tests', 'u-p01') = 1 and pg_temp.got('National from the tests', 'u-national-officer') = 0, 'a national resource reaches every chapter and skips the actor');
select is((select chapter_id from public.audit_log where action = 'resource.created' and entity_id = (select j ->> 'id' from c2)), null::uuid, 'a national audit row has no chapter');
select is((select j -> 'chapterName' from c2), 'null'::jsonb, 'a national resource has no chapter name');

-- a failure after the audit insert rolls everything back
create function public.zz_boom() returns trigger language plpgsql as $$ begin raise exception 'boom'; end $$;
create trigger zz_boom before insert on public.notifications for each row execute function public.zz_boom();
create temp table b9 on commit drop as select pg_temp.reserve('u-officer', (select ch1 from k), 'boom.pdf', 'pdf', 670) as j;
select pg_temp.put((select j from b9), 'u-officer', 670);
select ok(tests.throws_code('u-officer', format('select public.create_resource(%L, %L)', (select j ->> 'uploadId' from b9), pg_temp.input('Boom from the tests', (select ch1 from k))), 'P0001'), 'a failing notification fails the call');
drop trigger zz_boom on public.notifications;
select is((select count(*)::int from public.resources where title_en = 'Boom from the tests'), 0, 'the resource row was rolled back');
select is((select count(*)::int from public.audit_log where summary -> 'params' ->> 'title' = 'Boom from the tests'), 0, 'the audit row was rolled back');
select is((select consumed_at is null from public.resource_uploads where id = ((select j ->> 'uploadId' from b9))::uuid), true, 'the reservation stays open');

-- update_resource
create function pg_temp.upd(p text, id uuid, input jsonb, upload uuid default null, req uuid default null) returns jsonb language sql as $$
  select tests.rows_as(p, format('select public.update_resource(%L, %L, %L, %L) as r', id, input, upload, req)) -> 0 -> 'r'
$$;
select tests.set_now('2026-06-01 13:00:00+00');
create temp table u1 on commit drop as
select pg_temp.upd('u-officer', tests.uid('res-ch1-term-calendar'),
  jsonb_set(pg_temp.input('Term calendar renamed', (select ch1 from k), '1.1', 'meetings'), '{translations,bg,description}', '""'), null, '00000000-0000-4000-8000-0000000000d1') as j;
select is((select j -> 'translations' -> 'en' ->> 'title' from u1), 'Term calendar renamed', 'update_resource changes the title');
select is((select j ->> 'updatedAt' from u1), '2026-06-01T13:00:00.000Z', 'update_resource sets updated_at to the clock');
select is((select j -> 'translationStatus' ->> 'bg' from u1), 'missing', 'an emptied description makes that language missing');
select is(pg_temp.audits('resource.updated', tests.uid('res-ch1-term-calendar')), 1, 'exactly one resource.updated row');
select is((select metadata ->> 'previousVersion' from public.audit_log where action = 'resource.updated' and entity_id = tests.uid('res-ch1-term-calendar')::text), '1.1', 'the audit metadata names the previous version');
select ok((select metadata -> 'fields' from public.audit_log where action = 'resource.updated' and entity_id = tests.uid('res-ch1-term-calendar')::text) ? 'translations.en', 'the audit metadata lists the changed field names');
select is(pg_temp.upd('u-officer', tests.uid('res-ch1-term-calendar'),
  pg_temp.input('Term calendar renamed', (select ch1 from k), '1.1', 'meetings'), null, '00000000-0000-4000-8000-0000000000d1') ->> 'id', tests.uid('res-ch1-term-calendar')::text, 'an update replay returns the resource');
select is(pg_temp.audits('resource.updated', tests.uid('res-ch1-term-calendar')), 1, 'an update replay writes no second audit row');
select is(pg_temp.err('u-member', format('select public.update_resource(%L, %L)', tests.uid('res-ch1-officers-notes'), pg_temp.input('x', (select ch1 from k)))), 'PT404|dbCore.errors.notFound|', 'a hidden row is PT404');
select is(pg_temp.err('u-member', format('select public.update_resource(%L, %L)', tests.uid('res-ch1-term-calendar'), pg_temp.input('x', (select ch1 from k)))), 'PT403|dbCore.errors.forbidden|permission_denied', 'a visible row without permission is PT403');
select is(pg_temp.err('x-ch2-chairman', format('select public.update_resource(%L, %L)', tests.uid('res-ch1-term-calendar'), pg_temp.input('x', (select ch1 from k)))), 'PT404|dbCore.errors.notFound|', 'the ch-2 chairman gets PT404 for a ch-1 row');
select is(pg_temp.err('u-officer', format('select public.update_resource(%L, %L)', tests.uid('res-ch1-old-calendar'), pg_temp.input('x', (select ch1 from k)))), 'PT403|dbCore.errors.forbidden|invalid_transition', 'an archived row cannot be edited');
select is(pg_temp.err('u-officer', format('select public.update_resource(%L, %L)', tests.uid('res-ch1-welcome-pack'), pg_temp.input('x', null))), 'PT403|dbCore.errors.forbidden|permission_denied', 'a chapter officer cannot move a row to national');
select is(pg_temp.upd('x-nat-officer', tests.uid('res-ch1-welcome-pack'), pg_temp.input('Moved to national', null)) -> 'chapterId', 'null'::jsonb, 'a national secretary can move a ch-1 row to national');
select is((select chapter_id from public.audit_log where action = 'resource.updated' and entity_id = tests.uid('res-ch1-welcome-pack')::text), null::uuid, 'the audit row of the move carries the new (national) chapter');
-- client file fields are ignored without an upload
select is(pg_temp.upd('u-officer', tests.uid('res-ch1-attendance-sheet'),
  pg_temp.input('Attendance sheet', (select ch1 from k), '1.0', 'forms') || '{"fileName":"evil.exe","fileSize":5,"fileType":"zip"}') ->> 'fileName', 'printable-attendance-sheet.pdf', 'client file fields are ignored without a verified upload');
-- a new upload needs a new version
create temp table b10 on commit drop as select pg_temp.reserve('u-officer', (select ch1 from k), 'attendance-v2.pdf', 'pdf', 2222) as j;
select pg_temp.put((select j from b10), 'u-officer', 2222);
select is(pg_temp.err('u-officer', format('select public.update_resource(%L, %L, %L)', tests.uid('res-ch1-attendance-sheet'), pg_temp.input('Attendance sheet', (select ch1 from k), '1.0', 'forms'), (select j ->> 'uploadId' from b10))), 'PT422|resourcesDb.errors.versionUnchanged|', 'a new upload with an unchanged version is PT422');
create temp table u2 on commit drop as select pg_temp.upd('u-officer', tests.uid('res-ch1-attendance-sheet'), pg_temp.input('Attendance sheet', (select ch1 from k), '1.1', 'forms'), ((select j ->> 'uploadId' from b10))::uuid) as j;
select is((select j ->> 'fileName' from u2), 'attendance-v2.pdf', 'a verified upload with a new version replaces the file');
select is((select (j ->> 'fileSize')::bigint from u2), 2222::bigint, 'the new size comes from storage.objects');
select is((select storage_path from public.resources where id = tests.uid('res-ch1-attendance-sheet')), (select j ->> 'path' from b10), 'the row points at the new object');
select is((select count(*)::int from storage.objects where bucket_id = 'resources' and name = (select storage_path from public.resources where id = tests.uid('res-ch1-attendance-sheet')) ), 1, 'the new object exists');

-- archive and restore
select tests.set_now('2026-06-01 14:00:00+00');
create temp table a1 on commit drop as select tests.rows_as('u-officer', format('select public.archive_resource(%L, %L) as r', tests.uid('res-ch1-poster-s03'), '00000000-0000-4000-8000-0000000000e1')) -> 0 -> 'r' as j;
select is((select j ->> 'status' from a1), 'archived', 'archive_resource archives the row');
select is((select j ->> 'archivedAt' from a1), '2026-06-01T14:00:00.000Z', 'archived_at is the clock');
select is(pg_temp.audits('resource.archived', tests.uid('res-ch1-poster-s03')), 1, 'exactly one resource.archived row');
select is(jsonb_array_length(tests.rows_as('u-member', format('select id from public.resources where id = %L', tests.uid('res-ch1-poster-s03')))), 0, 'u-member no longer sees the archived row');
select is(tests.rows_as('u-officer', format('select public.archive_resource(%L, %L) as r', tests.uid('res-ch1-poster-s03'), '00000000-0000-4000-8000-0000000000e1')) -> 0 -> 'r' ->> 'status', 'archived', 'an archive replay returns the archived row');
select is(pg_temp.audits('resource.archived', tests.uid('res-ch1-poster-s03')), 1, 'an archive replay writes no second row');
select is(pg_temp.err('u-officer', format('select public.archive_resource(%L)', tests.uid('res-ch1-poster-s03'))), 'PT403|dbCore.errors.forbidden|invalid_transition', 'archiving twice is invalid_transition');
select is(pg_temp.err('u-officer', format('select public.restore_resource(%L)', tests.uid('res-ch1-term-calendar'))), 'PT403|dbCore.errors.forbidden|invalid_transition', 'restoring an active row is invalid_transition');
select is(pg_temp.err('u-member', format('select public.archive_resource(%L)', tests.uid('res-ch1-term-calendar'))), 'PT403|dbCore.errors.forbidden|permission_denied', 'a member cannot archive');
select is(pg_temp.err('u-treasurer', format('select public.archive_resource(%L)', tests.uid('res-ch1-term-calendar'))), 'PT403|dbCore.errors.forbidden|permission_denied', 'the treasurer cannot archive');
select is(pg_temp.err('x-ch2-chairman', format('select public.archive_resource(%L)', tests.uid('res-ch1-term-calendar'))), 'PT404|dbCore.errors.notFound|', 'the ch-2 chairman cannot archive a ch-1 row');
select is(pg_temp.err('x-ch2-chairman', format('select public.restore_resource(%L)', tests.uid('res-ch1-old-calendar'))), 'PT404|dbCore.errors.notFound|', 'the ch-2 chairman cannot restore a ch-1 row');
select is(tests.rows_as('u-officer', format('select public.restore_resource(%L) as r', tests.uid('res-ch1-old-calendar'))) -> 0 -> 'r' ->> 'status', 'active', 'restore_resource restores an archived row');
select is(pg_temp.audits('resource.restored', tests.uid('res-ch1-old-calendar')), 1, 'exactly one resource.restored row');
select is((select archived_at from public.resources where id = tests.uid('res-ch1-old-calendar')), null::timestamptz, 'restoring clears archived_at');
select is(tests.rows_as('x-nat-officer', format('select public.archive_resource(%L) as r', tests.uid('res-expense-claim'))) -> 0 -> 'r' ->> 'status', 'archived', 'a national secretary archives a national row');
select is((select chapter_id from public.audit_log where action = 'resource.archived' and entity_id = tests.uid('res-expense-claim')::text), null::uuid, 'a national archive row has no chapter');

-- the 21st open reservation is a PT409 (the 20th still works)
select count(pg_temp.reserve('u-officer', (select ch1 from k), 'filler.pdf', 'pdf', 100))
  from generate_series(1, 20 - (select count(*)::int from public.resource_uploads where uploaded_by = tests.uid('u-officer') and consumed_at is null and created_at > internal.now() - interval '1 hour'));
select is((select count(*)::int from public.resource_uploads where uploaded_by = tests.uid('u-officer') and consumed_at is null and created_at > internal.now() - interval '1 hour'), 20, 'twenty open reservations are allowed');
select is(pg_temp.err('u-officer', format('select public.begin_resource_upload(%L, ''a.pdf'', ''pdf'', 100)', (select ch1 from k))), 'PT409|resourcesDb.errors.uploadLimit|', 'the 21st open reservation is a conflict');

-- denied and failed calls write no audit row
select is((select count(*)::int from public.audit_log where entity_type = 'resource' and entity_id = tests.uid('res-ch1-welcome-pack')::text and action <> 'resource.updated'), 0, 'no denied call wrote an audit row');

-- the commit-time guard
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
select is(pg_temp.commit_check($$ update public.resources set title_en = 'Direct' where id = tests.uid('res-welcome-guide') $$), 'audit_missing', 'a direct update without an audit row fails with audit_missing');
select is(pg_temp.commit_check($$
  select internal.audit_append('resource.updated', 'resource', 'unrelated', null, null, 'messages.audit.resourceUpdated', '{}', '{}', null, true);
  update public.resources set title_en = 'Direct' where id = tests.uid('res-welcome-guide') $$), 'audit_missing', 'an unrelated audit row does not satisfy the guard');
select is(pg_temp.commit_check($$ update public.resource_download_counts set download_count = download_count + 1 where resource_id = tests.uid('res-welcome-guide') $$), 'ok', 'the counter needs no audit row');

select * from finish();
rollback;
