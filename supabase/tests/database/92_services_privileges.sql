-- Services (M4b.1): the twenty functions are security definer and executable by service_role only, the
-- new tables are closed to every API role, and the sink table holding plaintext codes is unreadable.
begin;
select plan(20);

create temp table svc_fns (sig text) on commit drop;
insert into svc_fns values
  ('public.outbox_claim(integer,text,integer)'), ('public.outbox_claim_digests(text,integer,text,integer,boolean)'),
  ('public.outbox_complete(uuid[],text,text,text,timestamptz)'), ('public.service_counter_take(text,text,integer,text)'),
  ('public.service_counter_release(text,text,text)'), ('public.service_invitation_email(text)'), ('public.service_invitation_get(uuid,text)'),
  ('public.service_member_exists(uuid)'), ('public.service_member_language(uuid)'), ('public.service_phone_verification()'),
  ('public.service_orphan_auth_user_ids(interval,integer)'), ('public.service_gate_probe(uuid)'),
  ('public.audit_checkpoint_take()'), ('public.audit_checkpoint_mark(bigint,text)'),
  ('public.storage_orphans(text,interval,integer)'), ('public.watermark_leftovers(interval,integer)'),
  ('public.resource_uploads_expired(integer)'), ('public.resource_uploads_forget(uuid[])'),
  ('public.service_purge_registry_rows()'), ('public.purge_service_data()'), ('public.job_run_record(text,boolean,jsonb)');

select is((select count(*)::int from svc_fns where to_regprocedure(sig) is not null), 21, 'every function exists with its fixed signature');
select is_empty($$ select s.sig from svc_fns s join pg_proc p on p.oid = s.sig::regprocedure where not p.prosecdef $$,
  'every function is security definer');
select is_empty($$ select s.sig from svc_fns s join pg_proc p on p.oid = s.sig::regprocedure
  where not coalesce(array_to_string(p.proconfig, ',') like '%search_path=""%', false) $$, 'every function pins an empty search_path');
select is_empty($$ select sig from svc_fns where not has_function_privilege('service_role', sig::regprocedure, 'execute') $$,
  'service_role executes every function');
select is_empty($$ select sig from svc_fns where has_function_privilege('authenticated', sig::regprocedure, 'execute')
  or has_function_privilege('anon', sig::regprocedure, 'execute') or has_function_privilege('public'::name, sig::regprocedure, 'execute') $$,
  'nobody else executes them');
select ok(tests.throws_code('anon', 'select public.outbox_claim()', '42501'), 'anon cannot claim the outbox');
select ok(tests.throws_code('u-admin', 'select public.outbox_claim()', '42501'), 'not even a sysadmin can claim the outbox');
select ok(tests.throws_code('u-member', 'select public.service_counter_take(''k'', ''s'', 1)', '42501'), 'a member cannot touch counters');
select ok(tests.throws_code('u-member', 'select public.audit_checkpoint_take()', '42501'), 'a member cannot take a checkpoint');
select ok(not has_function_privilege('service_role', 'internal.member_language(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'internal.member_language(uuid)', 'execute'), 'internal.member_language has no grant');

select is_empty($$ select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname in ('service_counters', 'audit_checkpoints', 'job_runs')
    and not (c.relrowsecurity and c.relforcerowsecurity) $$, 'the three tables have RLS enabled and forced');
select is((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname in ('service_counters', 'audit_checkpoints', 'job_runs')), 3, 'the three tables exist');
select is_empty($$ select t || ':' || r || ':' || p from unnest(array['service_counters', 'audit_checkpoints', 'job_runs']) t,
  unnest(array['anon', 'authenticated', 'service_role']) r, unnest(array['select', 'insert', 'update', 'delete']) p
  where has_table_privilege(r, 'public.' || t, p) $$, 'no API role has any privilege on them');
select is_empty($$ select p from unnest(array['select', 'insert', 'update', 'delete']) p
  where has_table_privilege('authenticated', 'public.email_outbox', p) $$, 'authenticated still has no privilege on email_outbox');
select ok(tests.throws_code('anon', 'select * from tests.sink_messages', '42501'), 'anon cannot read the sink');
select ok(tests.throws_code('u-member', 'select * from tests.sink_messages', '42501'), 'a member cannot read the sink');
select ok(tests.throws_code('service', 'select * from tests.sink_messages', '42501'), 'service_role cannot read the sink');
select is((select (relrowsecurity and relforcerowsecurity) from pg_class where oid = 'tests.sink_messages'::regclass), true, 'the sink forces RLS');
select is((select array_agg(name order by name) from tests.lint_allow where kind = 'service_function' and domain = 'services'),
  (select array_agg(n order by n) from (select distinct 'public.' || proname::text as n from svc_fns s join pg_proc p on p.oid = s.sig::regprocedure) x),
  'the lint rows of the services domain are exactly these functions');
select is_empty($$ select s.sig from svc_fns s join pg_proc p on p.oid = s.sig::regprocedure
  where p.prosrc ~* '(^|[^._a-z0-9])(now\(\)|current_date)' $$, 'no function reads now() directly');

select * from finish();
rollback;
