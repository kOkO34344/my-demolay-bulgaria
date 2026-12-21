-- Resources storage: a private 500 MiB bucket, upload-only into a reserved path, immutable objects, and no
-- client reads (the service role handles reads and the sweeper).
begin;
select plan(25);

select tests.set_now('2026-06-01 12:30:00+00');

create function pg_temp.err(p text, q text) returns text language plpgsql as $$
declare v_state text; v_msg text;
begin
  perform tests.as_persona(p);
  begin
    execute q;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    perform tests.reset();
    return v_state;
  end;
  perform tests.reset();
  return 'no error';
end $$;
create function pg_temp.ins(owner_p text, path text) returns text language sql as $$
  select format('insert into storage.objects (bucket_id, name, owner, owner_id, metadata) values (''resources'', %L, %L, %L, ''{"size": 1000, "mimetype": "application/pdf"}'')', path, tests.uid(owner_p), tests.uid(owner_p)::text)
$$;
create function pg_temp.slot(key text) returns text language sql as $$
  select storage_path from public.resource_uploads where id = tests.uid(key)
$$;
create function pg_temp.affected(p text, q text) returns int language plpgsql as $$
declare n int;
begin
  perform tests.as_persona(p);
  begin
    execute q;
    get diagnostics n = row_count;
  exception when others then
    perform tests.reset();
    return -1;
  end;
  perform tests.reset();
  return n;
end $$;

-- the bucket
select is((select public from storage.buckets where id = 'resources'), false, 'the resources bucket is private');
select is((select file_size_limit from storage.buckets where id = 'resources'), 524288000::bigint, 'the bucket limit is 500 MiB');
select ok((select 'application/pdf' = any (allowed_mime_types) and not ('text/html' = any (allowed_mime_types)) from storage.buckets where id = 'resources'), 'the bucket accepts the mapped content types only');
select is((select count(*)::int from storage.objects where bucket_id = 'resources'), 31, 'the fixtures left 30 resource objects and the registry object');

-- writes
select is(pg_temp.err('u-officer', pg_temp.ins('u-officer', pg_temp.slot('up-officer-open'))), 'no error', 'the uploader writes at the reserved path');
select is(pg_temp.err('u-officer', pg_temp.ins('u-officer', 'national/' || gen_random_uuid() || '/free.pdf')), '42501', 'an unreserved path is denied');
select is(pg_temp.err('u-officer', pg_temp.ins('u-officer', pg_temp.slot('up-ch2-open'))), '42501', 'another user''s reserved path is denied');
select is(pg_temp.err('x-ch2-chairman', pg_temp.ins('x-ch2-chairman', pg_temp.slot('up-officer-open-2'))), '42501', 'the reserved path of another user is denied (reverse)');
select is(pg_temp.err('u-officer', pg_temp.ins('u-officer', pg_temp.slot('up-officer-consumed'))), '42501', 'a consumed reservation is denied');
select is(pg_temp.err('u-officer', pg_temp.ins('u-officer', pg_temp.slot('up-officer-old'))), '42501', 'a reservation older than an hour is denied');
select is(pg_temp.err('u-officer', pg_temp.ins('u-member', pg_temp.slot('up-officer-open-2'))), 'no error', 'the reservation decides who may write; the owner column is not checked (the Storage API leaves it empty)');
select is(pg_temp.err('anon', pg_temp.ins('u-officer', pg_temp.slot('up-officer-open-2'))), '42501', 'anon cannot insert');
select is(pg_temp.err('x-locked-suspended', pg_temp.ins('x-locked-suspended', pg_temp.slot('up-officer-open-2'))), '42501', 'a locked user cannot insert');
select tests.set_now('2026-06-01 13:10:00+00');
select is(pg_temp.err('u-officer', pg_temp.ins('u-officer', pg_temp.slot('up-officer-open-2'))), '42501', 'the reservation expires one hour after it was made');
select tests.set_now('2026-06-01 12:30:00+00');
select is(pg_temp.err('u-officer', 'insert into storage.objects (bucket_id, name, owner, owner_id) values (''resources'', ''x'', null, null)'), '42501', 'a null owner is denied');

-- immutability
select is(pg_temp.affected('u-officer', 'update storage.objects set metadata = ''{}'' where bucket_id = ''resources'''), 0, 'the uploader cannot update objects');
select is(pg_temp.affected('u-admin', 'update storage.objects set metadata = ''{}'' where bucket_id = ''resources'''), 0, 'the sysadmin cannot update objects');
select cmp_ok(pg_temp.affected('u-officer', 'delete from storage.objects where bucket_id = ''resources'''), '<=', 0, 'the uploader cannot delete objects (no row, or refused by storage)');
select cmp_ok(pg_temp.affected('u-admin', 'delete from storage.objects where bucket_id = ''resources'''), '<=', 0, 'the sysadmin cannot delete objects (no row, or refused by storage)');

-- reads
select is(jsonb_array_length(tests.rows_as('u-s03', 'select name from storage.objects where bucket_id = ''resources''')), 0, 'a member cannot read any resource object');
select is(jsonb_array_length(tests.rows_as('u-par1', 'select name from storage.objects where bucket_id = ''resources''')), 0, 'a parent cannot read any resource object');
select is(jsonb_array_length(tests.rows_as('u-officer', 'select name from storage.objects where bucket_id = ''resources''')), 3, 'the uploader sees only the objects of their own open reservations (an upload returns the row it writes)');
select is(jsonb_array_length(tests.rows_as('u-admin', 'select name from storage.objects where bucket_id = ''resources''')), 0, 'not even the sysadmin can list the bucket');
select is(jsonb_array_length(tests.rows_as('anon', 'select name from storage.objects where bucket_id = ''resources''')), 0, 'anon cannot read');
select ok(jsonb_array_length(tests.rows_as('service', 'select name from storage.objects where bucket_id = ''resources''')) >= 31, 'service_role reads the bucket');

select * from finish();
rollback;
