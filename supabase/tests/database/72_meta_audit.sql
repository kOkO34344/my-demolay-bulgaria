-- Meta-test over tests.audited_rpcs (every item's seed adds one row per audited RPC): each RPC is called
-- as its persona and must write exactly one audit_log row with the registered action; the rows it wrote
-- (summary params and metadata, as text) must hold no e-mail address, phone number or DeM ID.
begin;
select plan(3 + 2 * (select count(*)::int from tests.audited_rpcs));

create function pg_temp.run_audited(p_rpc text) returns table (new_rows int, action_rows int, pii text) language plpgsql as $$
declare
  r tests.audited_rpcs%rowtype;
  v_before bigint;
  v_args text;
  v_q text;
begin
  select * into r from tests.audited_rpcs where rpc = p_rpc;
  select coalesce(max(seq), 0) into v_before from public.audit_log;
  select string_agg(format('%I => %L', a.key,
           case when jsonb_typeof(a.value) = 'string' and (a.value #>> '{}') like 'uid:%' then tests.uid(substr(a.value #>> '{}', 5))::text
                when jsonb_typeof(a.value) = 'string' then a.value #>> '{}'
                else a.value::text end), ', ')
    into v_args from jsonb_each(r.args) a;
  v_q := format('select public.%I(%s)', r.rpc, coalesce(v_args, ''));
  perform tests.as_persona(r.persona);
  begin
    execute v_q;
  exception when others then
    perform tests.reset();
    raise;
  end;
  perform tests.reset();
  return query
  select (select count(*)::int from public.audit_log l where l.seq > v_before),
         (select count(*)::int from public.audit_log l where l.seq > v_before and l.action = r.action),
         (select string_agg(distinct m[1], ', ')
            from public.audit_log l, lateral regexp_matches(l.summary::text || ' ' || l.metadata::text,
              '([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|\+[0-9][0-9 ]{7,}[0-9]|\m0[0-9]{9}\M|DEM-[A-Z]{2}-[0-9]{3,})', 'gi') m
           where l.seq > v_before);
end $$;

select cmp_ok((select count(*)::int from tests.audited_rpcs), '>=', 4, 'the foundation registers its audited RPCs');
select is((select count(*)::int from tests.audited_rpcs a where not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = a.rpc)), 0, 'every registered RPC exists in public');
select is((select count(*)::int from tests.audited_rpcs a where not exists (select 1 from app.audit_actions c where c.code = a.action)), 0, 'every registered action is a known audit action');

create temp table audited_results as
select a.rpc, a.action, r.new_rows, r.action_rows, r.pii
  from tests.audited_rpcs a cross join lateral pg_temp.run_audited(a.rpc) r;

select ok(r.action_rows = 1, r.rpc || ' writes exactly one ' || r.action || ' row') from audited_results r order by r.rpc;
select ok(r.pii is null, r.rpc || ' leaves no e-mail, phone or DeM ID in its audit rows') from audited_results r order by r.rpc;

select * from finish();
rollback;
