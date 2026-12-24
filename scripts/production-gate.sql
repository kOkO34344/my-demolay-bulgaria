-- Production gate (M3, "required before the first production apply", run again after launch).
-- Run by scripts/production-gate.sh. Pure reads: the session is read only, and every table is read
-- through query_to_xml only when it exists, so the file also works before the first apply.
-- Each row is `check|PASS or FAIL|detail`. :before_apply is 'true' or 'false'.
\set ON_ERROR_STOP on
set default_transaction_read_only = on;

with counts as (
  select
    case when to_regclass('public.members') is null then 0 else
      (xpath('//c/text()', query_to_xml(
        'select count(*) as c from public.members where is_fictional', false, true, '')))[1]::text::bigint
    end as fictional,
    case when to_regclass('internal.settings') is null then 0 else
      (xpath('//c/text()', query_to_xml(
        'select count(*) as c from internal.settings where key = ''env''', false, true, '')))[1]::text::bigint
    end as env_rows,
    case when to_regclass('internal.settings') is null then 'off' else
      (xpath('//v/text()', query_to_xml(
        'select coalesce(max(value), ''off'') as v from internal.settings where key = ''phone_verification''',
        false, true, '')))[1]::text
    end as phone_switch,
    case when to_regclass('public.audit_checkpoints') is null then 0 else
      (xpath('//c/text()', query_to_xml(
        'select count(*) as c from public.audit_checkpoints where taken_at > now() - interval ''26 hours''',
        false, true, '')))[1]::text::bigint
    end as checkpoints
),
expected(job) as (
  values ('purge'), ('sweep-storage'), ('audit-checkpoint'), ('auth-orphans'), ('senior-transition'), ('dues-daily')
),
missing_jobs as (
  select string_agg(e.job, ', ' order by e.job) as names
  from expected e
  where case
    when to_regclass('public.job_runs') is null then true
    else (xpath('//c/text()', query_to_xml(format(
      'select count(*) as c from public.job_runs where job = %L and ok and finished_at > now() - interval ''26 hours''',
      e.job), false, true, '')))[1]::text::bigint = 0
  end
),
checks(n, name, ok, detail, after_apply) as (
  select 1, 'no fictional members', fictional = 0, fictional || ' fictional members', false from counts
  union all
  select 2, 'no env row in internal.settings', env_rows = 0, env_rows || ' rows', false from counts
  union all
  select 3, 'no tests schema', to_regnamespace('tests') is null, 'schema tests', false
  union all
  select 4, 'no service_gate_probe function',
    to_regprocedure('public.service_gate_probe(uuid)') is null, 'public.service_gate_probe', false
  union all
  select 5, 'audit checkpoint in the last 26 hours', checkpoints > 0, checkpoints || ' rows', true from counts
  union all
  select 6, 'every job ran in the last 26 hours', names is null, coalesce('missing: ' || names, 'all ran'), true
    from missing_jobs
  union all
  -- DECISIONS 2026-12-23: the switch is reported, and production-gate.sh checks it against the SMS provider
  -- the health check names (`none` is accepted only while this says off).
  select 7, 'phone verification switch', phone_switch in ('on', 'off'), phone_switch, false from counts
)
select name || '|' || case when ok then 'PASS' else 'FAIL' end || '|' || detail
from checks
where not (:'before_apply'::boolean and after_apply)
order by n;
