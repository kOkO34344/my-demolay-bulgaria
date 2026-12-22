-- Services (M4b.1): storage orphans and upload reservations, the watermarked copies, the purges and the job log.
begin;
select plan(24);
select tests.set_now('2026-06-01T00:00:00Z');

create function pg_temp.names(q text) returns text[] language sql as $$
  select coalesce(array_agg(e ->> 'n' order by e ->> 'n'), '{}') from jsonb_array_elements(tests.rows_as('service', q)) e
$$;
create function pg_temp.obj(b text, n text, age interval default '2 days') returns void language sql as $$
  insert into storage.objects (bucket_id, name, created_at) values (b, n, internal.now() - age)
$$;
create function pg_temp.orphans(b text) returns text[] language sql as $$
  select array(select n from unnest(pg_temp.names(format('select n from public.storage_orphans(%L) n', b))) n where n like '%/t92/%')
$$;

-- one referenced, one orphan and one young object per bucket
select pg_temp.obj('post-photos', 'p/t92/orphan.png'), pg_temp.obj('post-photos', 'p/t92/young.png', '1 hour');
-- the seeded post photos have objects already; make them old so only the reference keeps them
update storage.objects set created_at = internal.now() - interval '2 days'
 where bucket_id = 'post-photos' and name in (select storage_path from public.post_photos);
select pg_temp.obj('avatars', 'a/t92/ref.png'), pg_temp.obj('avatars', 'a/t92/orphan.png'), pg_temp.obj('avatars', 'a/t92/young.png', '1 hour');
update public.members set avatar_path = 'a/t92/ref.png' where user_id = tests.uid('u-member');
select pg_temp.obj('event-images', 'e/t92/ref.png'), pg_temp.obj('event-images', 'e/t92/orphan.png'), pg_temp.obj('event-images', 'e/t92/young.png', '1 hour');
update public.events set image_path = 'e/t92/ref.png' where id = (select id from public.events order by id limit 1);

select is(pg_temp.orphans('post-photos'), array['p/t92/orphan.png'], 'post-photos: the old unreferenced object only');
select is((select count(*)::int from unnest(pg_temp.names('select n from public.storage_orphans(''post-photos'') n')) n
            join public.post_photos p on p.storage_path = n), 0, 'a referenced post photo is kept');
select ok(exists (select 1 from storage.objects o join public.post_photos p on p.storage_path = o.name where o.bucket_id = 'post-photos'), 'the seed has a referenced post photo object');
select is(pg_temp.orphans('avatars'), array['a/t92/orphan.png'], 'avatars: referenced and young objects are kept');
select is(pg_temp.orphans('event-images'), array['e/t92/orphan.png'], 'event-images: referenced and young objects are kept');
select ok('p/t92/young.png' = any (pg_temp.names('select n from public.storage_orphans(''post-photos'', ''1 minute'') n')), 'the age is a parameter');
select ok(tests.throws_code('service', 'select public.storage_orphans(''resources'')', 'PT422'), 'another bucket is PT422');
select ok(tests.throws_code('service', 'select public.storage_orphans(null)', 'PT422'), 'no bucket is PT422');

select pg_temp.obj('resources', '_watermarked/t92/old.pdf', '2 hours'), pg_temp.obj('resources', '_watermarked/t92/new.pdf', '10 minutes'),
  pg_temp.obj('resources', 't92/_watermarked/no.pdf', '2 hours');
select is(pg_temp.names('select n from public.watermark_leftovers() n'), array['_watermarked/t92/old.pdf'], 'only old copies under the prefix');

-- upload reservations
delete from public.resource_uploads;
create function pg_temp.upload(i int, age interval, consumed boolean) returns void language sql as $$
  insert into public.resource_uploads (id, uploaded_by, reserved_resource_id, storage_path, file_name, file_type, declared_size, created_at, consumed_at)
  values (('92000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid, tests.uid('u-admin'), gen_random_uuid(),
    tests.uid('u-admin')::text || '/t92/' || i || '.pdf', 'f.pdf', 'application/pdf', 10, internal.now() - age,
    case when consumed then internal.now() end)
$$;
select pg_temp.upload(1, '25 hours', false), pg_temp.upload(2, '23 hours', false), pg_temp.upload(3, '48 hours', true);
select is((select array_agg(e ->> 'id') from jsonb_array_elements(tests.rows_as('service', 'select * from public.resource_uploads_expired()')) e),
  array['92000000-0000-4000-8000-000000000001'], 'only unconsumed reservations older than a day');
select is((tests.rows_as('service', 'select public.resource_uploads_forget(array[''92000000-0000-4000-8000-000000000001'', ''92000000-0000-4000-8000-000000000003'']::uuid[]) as r') -> 0 ->> 'r'),
  '1', 'forget deletes only unconsumed rows');
select is((select array_agg(right(id::text, 1) order by id) from public.resource_uploads), array['2', '3'], 'the consumed row stays');

-- purge
delete from public.email_outbox;
delete from public.service_counters;
delete from public.job_runs;
delete from tests.sink_messages;
create function pg_temp.mail(k text, s text, age interval) returns void language sql as $$
  insert into public.email_outbox (user_id, category, key, mode, state, created_at, sent_at)
  values (tests.uid('u-member'), 'events', k, 'immediate', s, internal.now() - age, case when s = 'sent' then internal.now() - age end)
$$;
select pg_temp.mail('sent.old', 'sent', '31 days'), pg_temp.mail('sent.new', 'sent', '29 days'), pg_temp.mail('skipped.old', 'skipped', '31 days'),
  pg_temp.mail('failed.old', 'failed', '91 days'), pg_temp.mail('failed.new', 'failed', '89 days'), pg_temp.mail('pending.old', 'pending', '400 days');
insert into public.service_counters values (repeat('a', 64), internal.now() - interval '3 days', 1), (repeat('b', 64), internal.now() - interval '1 day', 1);
insert into public.job_runs (job, ok, finished_at) values ('old', true, internal.now() - interval '91 days'), ('new', true, internal.now() - interval '89 days');
insert into tests.sink_messages (created_at, channel, recipient, body) values
  (internal.now() - interval '4 days', 'email', 'a@example.org', 'x'), (internal.now() - interval '1 day', 'sms', '+359000000999', 'y');
create temp table pr on commit drop as select tests.rows_as('service', 'select public.purge_service_data() as r') -> 0 -> 'r' as r;
select is((select r from pr), '{"outboxDone":2,"outboxFailed":1,"counters":1,"jobRuns":1,"sinkMessages":1}'::jsonb, 'the counts of what was deleted');
select is((select array_agg(key order by key) from public.email_outbox), array['failed.new', 'pending.old', 'sent.new'], 'young and pending rows stay');
select is((select count(*)::int from public.service_counters), 1, 'the young counter stays');
select is((select array_agg(job) from public.job_runs), array['new'], 'the young job run stays');
select is((select count(*)::int from tests.sink_messages), 1, 'the young sink message stays');

-- registry rows
delete from public.registry_imports where status in ('staging', 'validated', 'applying');
insert into public.registry_imports (id, filename, file_sha256, status, row_count) values
  ('92000000-0000-4000-8000-0000000000f1', 'x.csv', repeat('0', 64), 'discarded', 1);
insert into public.registry_import_rows (import_id, row_no, external_ref, dem_id, first_name, last_name, birth_date, chapter_code, member_type, registry_status)
values ('92000000-0000-4000-8000-0000000000f1', 1, 'r1', 'DEM-T92-1', 'A', 'B', '2009-01-01', 'sf', 'active', 'active');
select is((tests.rows_as('service', 'select public.service_purge_registry_rows() as r') -> 0 ->> 'r')::int >= 1, true, 'the registry purge is wrapped');
select is((select count(*)::int from public.registry_import_rows where import_id = '92000000-0000-4000-8000-0000000000f1'), 0, 'the discarded rows are gone');

-- job log
select lives_ok($$ select tests.rows_as('service', 'select public.job_run_record(''purge'', true, ''{"n":1}'')') $$, 'record a run');
select is((select job || ' ' || ok::text || ' ' || (summary ->> 'n') || ' ' || (finished_at = internal.now())::text from public.job_runs where job = 'purge'),
  'purge true 1 true', 'stored with the clock');
select tests.rows_as('service', format('select public.job_run_record(''big'', false, %L)', jsonb_build_object('s', repeat('я"', 3000))));
select is((select summary ->> 'truncated' from public.job_runs where job = 'big'), 'true', 'a long summary is cut');
select ok((select octet_length(summary::text) <= 2048 from public.job_runs where job = 'big'), 'to at most 2 KB');
select tests.rows_as('service', 'select public.job_run_record(''empty'', true)');
select is((select summary from public.job_runs where job = 'empty'), '{}'::jsonb, 'the summary defaults to empty');

select * from finish();
rollback;
