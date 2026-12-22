-- Services (M4b.1): the checkpoint of the audit hash chain.
begin;
select plan(18);
select tests.set_now('2026-06-01T00:00:00Z');

delete from public.audit_checkpoints;
create function pg_temp.take() returns jsonb language sql as $$
  select tests.rows_as('service', 'select public.audit_checkpoint_take() as r') -> 0 -> 'r'
$$;
create function pg_temp.write() returns void language sql as $$
  select internal.audit_append('chapter.updated', 'chapter', 'c0a00000-0000-4000-8000-000000000001', 'c0a00000-0000-4000-8000-000000000001',
    null, 'chapters.audit.updated', '{}', '{}', null, true)
$$;

select pg_temp.write();
create temp table t1 on commit drop as select pg_temp.take() as r;
select is(tests.keys((select r from t1)), array['chainOk', 'firstBadSeq', 'id', 'previous', 'rowHash', 'seq', 'takenAt'], 'the answer shape');
select is((select (r ->> 'seq')::bigint from t1), (select max(seq) from public.audit_log), 'the head of a populated log');
select is((select r ->> 'rowHash' from t1), (select encode(row_hash, 'hex') from public.audit_log order by seq desc limit 1), 'with its hash');
select is((select r ->> 'chainOk' from t1), 'true', 'an intact chain is ok');
select is((select r -> 'previous' from t1), 'null'::jsonb, 'no earlier checkpoint');

select pg_temp.write();
create temp table t2 on commit drop as select pg_temp.take() as r;
select is((select r -> 'previous' from t2), (select jsonb_build_object('seq', r -> 'seq', 'rowHash', r -> 'rowHash') from t1), 'the second checkpoint links to the first');
select is((select r ->> 'chainOk' from t2), 'true', 'and is ok');

update public.audit_checkpoints set row_hash = repeat('a', 64) where id = (select (r ->> 'id')::bigint from t2);
select is(pg_temp.take() ->> 'chainOk', 'false', 'a stored head hash that no longer matches is not ok');
update public.audit_checkpoints set seq = seq + 100;
select is(pg_temp.take() ->> 'chainOk', 'false', 'a head that went backwards is not ok');

-- a broken chain
delete from public.audit_checkpoints;
alter table public.audit_log disable trigger audit_log_no_update_delete;
update public.audit_log set summary = '{"kind":"key","key":"x","params":{}}' where seq = 1;
create temp table t3 on commit drop as select pg_temp.take() as r;
select is((select r ->> 'firstBadSeq' from t3), '1', 'the first bad row is reported');
select is((select r ->> 'chainOk' from t3), 'false', 'and the chain is not ok');

-- an empty log
delete from public.audit_checkpoints;
delete from public.audit_log;
create temp table t4 on commit drop as select pg_temp.take() as r;
select is((select (r ->> 'seq') || ' ' || (r ->> 'rowHash') || ' ' || (r ->> 'chainOk') from t4), '0 ' || repeat('0', 64) || ' true', 'an empty log gives the genesis head');

select lives_ok(format('select tests.rows_as(''service'', %L)', 'select public.audit_checkpoint_mark(' || ((select r ->> 'id' from t4)) || ', ''email'')'), 'mark a delivery');
select is((select delivery || ' ' || (delivered_at = internal.now())::text from public.audit_checkpoints where id = (select (r ->> 'id')::bigint from t4)), 'email true', 'delivery and time are stored');
select ok(tests.throws_code('service', 'select public.audit_checkpoint_mark(1, ''pigeon'')', 'PT422'), 'an unknown delivery is PT422');
select ok(tests.throws_code('service', 'select public.audit_checkpoint_mark(999999, ''none'')', 'PT404'), 'an unknown checkpoint is PT404');
select lives_ok(format('select tests.rows_as(''service'', %L)', 'select public.audit_checkpoint_mark(' || ((select r ->> 'id' from t4)) || ', ''failed'')'), 'failed is accepted');
select is((select delivery from public.audit_checkpoints where id = (select (r ->> 'id')::bigint from t4)), 'failed', 'and stored');

select * from finish();
rollback;
