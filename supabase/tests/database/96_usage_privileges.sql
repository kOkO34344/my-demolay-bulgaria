-- M2g.1: privileges of the usage objects. No grant on the raw tables or the roll-up, the service-only functions
-- are service-only, the reads are closed to anon, and every function is a definer with the empty search_path.
begin;
select plan(14);

select ok(not has_table_privilege('authenticated', t, p), format('authenticated has no %s on %s', p, t))
  from unnest(array['public.usage_sessions', 'public.usage_events', 'public.usage_daily']) t,
       unnest(array['select']) p;
select ok(not has_table_privilege('anon', 'public.usage_sessions', 'select'), 'anon cannot read the sessions');
select is_empty($$ select t || ':' || p from unnest(array['public.usage_sessions', 'public.usage_events', 'public.usage_daily', 'public.usage_geo_attribution']) t,
  unnest(array['select', 'insert', 'update', 'delete']) p, unnest(array['anon', 'authenticated']) r
  where has_table_privilege(r, t, p) $$, 'neither anon nor authenticated holds any privilege on the usage tables');
select ok(not has_function_privilege('authenticated', 'public.service_usage_record_session(uuid, inet, text, text, text, numeric, numeric, text, text)', 'execute'), 'authenticated cannot record a session');
select ok(has_function_privilege('service_role', 'public.service_usage_record_session(uuid, inet, text, text, text, numeric, numeric, text, text)', 'execute'), 'service_role records a session');
select ok(not has_function_privilege('authenticated', 'public.service_usage_geo_attribution_set(text, text)', 'execute'), 'authenticated cannot set the geo attribution');
select ok(not has_function_privilege('authenticated', 'internal.usage_rollup(int)', 'execute'), 'the roll-up is not a client function');
select ok(not has_function_privilege('authenticated', 'internal.usage_purge(timestamptz, int)', 'execute'), 'the purge is not a client function');
select ok(not has_function_privilege('anon', 'public.usage_overview(date, date, boolean)', 'execute'), 'anon cannot read the overview');
select ok(not has_function_privilege('anon', 'public.usage_user_detail(uuid, date, date)', 'execute'), 'anon cannot read a person');
select ok(not has_function_privilege('anon', 'public.record_usage_events(uuid, jsonb)', 'execute'), 'anon cannot post events');
select is_empty($$ select p.proname from pg_proc p
  where p.proname ~ '^(usage_|record_usage|service_usage)' and p.pronamespace in ('public'::regnamespace, 'internal'::regnamespace)
    and not (p.prosecdef and coalesce(array_to_string(p.proconfig, ','), '') like '%search_path=""%')
    and p.proname not in ('usage_check_range') $$, 'every usage function is a definer with the empty search_path');

select * from finish();
rollback;
