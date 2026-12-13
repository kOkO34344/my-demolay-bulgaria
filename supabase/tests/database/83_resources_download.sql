-- Resources: request_resource_download (the only download authorization point): atomic counter, ritual log
-- and watermark, masking, archived rows, locked accounts, response shape, and who may read the log.
begin;
select plan(37);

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
create function pg_temp.dl(p text, mock text) returns jsonb language sql as $$
  select tests.rows_as(p, format('select public.request_resource_download(%L) as r', tests.uid(mock))) -> 0 -> 'r'
$$;
create function pg_temp.cnt(mock text) returns bigint language sql as $$
  select download_count from public.resource_download_counts where resource_id = tests.uid(mock)
$$;

-- counter: one call, one increment, no audit, no updated_at change
create temp table before_ on commit drop as
select pg_temp.cnt('res-ch1-welcome-pack') as c, (select updated_at from public.resources where id = tests.uid('res-ch1-welcome-pack')) as u,
       (select count(*)::int from public.audit_log) as a, (select count(*)::int from public.resource_download_log) as l;
create temp table d1 on commit drop as select pg_temp.dl('u-s03', 'res-ch1-welcome-pack') as j;
select is(pg_temp.cnt('res-ch1-welcome-pack'), (select c + 1 from before_), 'one download is exactly one increment');
select is((select j ->> 'watermark' from d1), 'false', 'a plain resource is not watermarked');
select is((select count(*)::int from public.resource_download_log), (select l from before_), 'a plain download writes no log row');
select is((select updated_at from public.resources where id = tests.uid('res-ch1-welcome-pack')), (select u from before_), 'a download does not change updated_at');
select is((select count(*)::int from public.audit_log), (select a from before_), 'a download writes no audit row');
select pg_temp.dl('u-s03', 'res-ch1-welcome-pack');
select is(pg_temp.cnt('res-ch1-welcome-pack'), (select c + 2 from before_), 'a second download is a second increment');
select ok((select prosrc from pg_proc where oid = 'public.request_resource_download(uuid)'::regprocedure) ~* 'on conflict \(resource_id\) do update set download_count = c\.download_count \+ 1',
  'the counter is one upsert increment, not a read followed by a write');
select ok((select prosrc from pg_proc where oid = 'public.request_resource_download(uuid)'::regprocedure) !~* 'from\s+public\.resource_download_counts', 'the function never reads the counter before writing it');

-- response shape
select is(pg_temp.keys_c((select j from d1)), array['bucket', 'contentType', 'fileName', 'fileSize', 'path', 'reader', 'requestedAt', 'resourceId', 'watermark'], 'the response holds exactly the documented keys (no URL)');
select is(pg_temp.keys_c((select j -> 'reader' from d1)), array['avatarUrl', 'displayName', 'id'], 'the reader holds exactly id, displayName and avatarUrl');
select is((select j -> 'reader' ->> 'id' from d1), tests.uid('u-s03')::text, 'the reader is the caller');
select is((select j ->> 'bucket' from d1), 'resources', 'the bucket is returned');
select is((select j ->> 'path' from d1), (select storage_path from public.resources where id = tests.uid('res-ch1-welcome-pack')), 'the path is the stored object path');
select is((select j ->> 'requestedAt' from d1), '2026-06-01T12:30:00.000Z', 'requestedAt is the clock');
select ok(not exists (select 1 from jsonb_each_text((select j from d1)) e where e.value ~* '^https?://'), 'no value is a URL');

-- rituals: watermark and a log row per reader
select is(pg_temp.dl('u-s03', 'res-ritual-initiatory') ->> 'watermark', 'true', 'a ritual download is watermarked (u-s03)');
select is(pg_temp.dl('u-advisor', 'res-ritual-initiatory') ->> 'watermark', 'true', 'a ritual download is watermarked (u-advisor)');
select is(pg_temp.dl('u-par1', 'res-ritual-initiatory') ->> 'watermark', 'true', 'a ritual download is watermarked (a parent)');
select is((select count(*)::int from public.resource_download_log where resource_id = tests.uid('res-ritual-initiatory')), 3, 'three ritual downloads, three log rows');
select is((select count(*)::int from public.resource_download_log where resource_id = tests.uid('res-ritual-initiatory') and user_id = tests.uid('u-par1') and chapter_id is null and watermarked), 1, 'the log row names the reader and a national ritual has no chapter');
select is(pg_temp.dl('u-s03', 'res-ch1-ritual-study') ->> 'watermark', 'true', 'a chapter ritual is watermarked');
select is((select chapter_id from public.resource_download_log where resource_id = tests.uid('res-ch1-ritual-study')), 'c0a00000-0000-4000-8000-000000000001'::uuid, 'the log row of a chapter ritual carries the chapter');
select is(pg_temp.cnt('res-ritual-initiatory'), 15::bigint, 'ritual downloads are counted too (12 + 3)');

-- masking, archived rows, locked accounts
select is(pg_temp.err('u-p01', format('select public.request_resource_download(%L)', tests.uid('res-ch1-welcome-pack'))), 'PT404|dbCore.errors.notFound|', 'a ch-2 member gets PT404 for a ch-1 row');
select is(pg_temp.cnt('res-ch1-welcome-pack'), (select c + 2 from before_), 'the counter is unchanged by a refused download');
select is(pg_temp.err('u-member', format('select public.request_resource_download(%L)', tests.uid('res-minutes-template'))), 'PT404|dbCore.errors.notFound|', 'a leadership row is PT404 for an ordinary member');
select is(pg_temp.err('u-member', format('select public.request_resource_download(%L)', gen_random_uuid())), 'PT404|dbCore.errors.notFound|', 'a missing id is the same PT404');
select is(pg_temp.err('u-admin', format('select public.request_resource_download(%L)', tests.uid('res-officer-handbook-2024'))), 'PT403|dbCore.errors.forbidden|invalid_transition', 'an archived row cannot be downloaded, even by the sysadmin');
select is(pg_temp.cnt('res-officer-handbook-2024'), 212::bigint, 'the archived counter is unchanged');
select is(pg_temp.err('u-s10', format('select public.request_resource_download(%L)', tests.uid('res-welcome-guide'))), 'PT403|dbCore.errors.forbidden|account_inactive', 'a suspended member is refused');
select is(pg_temp.err('u-s11', format('select public.request_resource_download(%L)', tests.uid('res-welcome-guide'))), 'PT403|dbCore.errors.forbidden|account_inactive', 'a pending member is refused');
select is(pg_temp.err('x-expelled', format('select public.request_resource_download(%L)', tests.uid('res-welcome-guide'))), 'PT403|dbCore.errors.forbidden|account_inactive', 'an expelled member is refused');
select is(pg_temp.cnt('res-welcome-guide'), 148::bigint, 'locked accounts leave the counter alone');
select is(has_function_privilege('anon', 'public.request_resource_download(uuid)', 'execute'), false, 'anon has no execute privilege on request_resource_download');

-- the ritual log is readable by audit readers only
select is(jsonb_array_length(tests.rows_as('u-officer', 'select id from public.resource_download_log')), 0, 'a chapter secretary sees no log rows');
select is(jsonb_array_length(tests.rows_as('u-advisor', 'select id from public.resource_download_log')), 0, 'the chairman (no audit.read.chapter) sees no log rows');
select is(jsonb_array_length(tests.rows_as('u-admin', 'select id from public.resource_download_log')), 4, 'the sysadmin sees every log row');

select * from finish();
rollback;
