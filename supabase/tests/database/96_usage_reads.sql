-- M2g.1: who reads the aggregates and the per-person views; no IP, user id or session id in an aggregate; a
-- group of one is shown with its real count; the per-person reads write one audit row each with no IP in it.
begin;
select plan(20);
select tests.set_now('2026-06-01T08:00:00Z');
create temp table s on commit drop as
  select internal.usage_record_session(tests.uid('x-senior'), '203.0.113.77', 'RO', null, 'Bucharest', 44.43, 26.10, 'Chrome', 'tablet') as id;
select tests.set_now('2026-06-01T09:00:00Z');

create function pg_temp.call(p text, q text) returns jsonb language sql as $$
  select tests.rows_as(p, 'select ' || q || ' as r') -> 0 -> 'r'
$$;
create function pg_temp.err(q text, p text) returns text language plpgsql as $$
declare v_state text; v_msg text;
begin
  perform tests.as_persona(p);
  begin
    execute q;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    perform tests.reset();
    return v_state || ':' || v_msg;
  end;
  perform tests.reset();
  return 'ok';
end $$;

-- who reads the overview: the system administrator and the National Secretary; not a member, a Chairman, the
-- National Coordinator (the National Representative and the EO hold the same grant as the generated can-parity
-- cases prove).
select ok((pg_temp.call('u-admin', 'public.usage_overview(''2026-05-01'', ''2026-06-01'')') -> 'totals') is not null, 'the system administrator reads the overview');
select ok((pg_temp.call('x-nat-officer', 'public.usage_overview(''2026-05-01'', ''2026-06-01'')') -> 'totals') is not null, 'the National Secretary reads the overview');
select is(pg_temp.err('select public.usage_overview(''2026-05-01'', ''2026-06-01'')', 'u-member'), 'PT403:usageDb.errors.forbidden', 'a member is refused');
select is(pg_temp.err('select public.usage_overview(''2026-05-01'', ''2026-06-01'')', 'u-advisor'), 'PT403:usageDb.errors.forbidden', 'a Chairman is refused');
select is(pg_temp.err('select public.usage_overview(''2026-05-01'', ''2026-06-01'')', 'u-national-officer'), 'PT403:usageDb.errors.forbidden', 'the National Coordinator is refused');
select is(pg_temp.err('select public.usage_breakdown(''city'', ''2026-05-01'', ''2026-06-01'')', 'u-treasurer'), 'PT403:usageDb.errors.forbidden', 'a treasurer is refused the breakdown');
select is(pg_temp.err('select public.usage_overview(''2025-01-01'', ''2026-06-01'')', 'u-admin'), 'PT422:usageDb.errors.invalidRange', 'a range over 400 days is refused');
select is(pg_temp.err('select public.usage_breakdown(''ip'', ''2026-05-01'', ''2026-06-01'')', 'u-admin'), 'PT422:usageDb.errors.invalidDimension', 'an unknown dimension is refused');

-- a group of one, with no IP, user id or session id in the aggregates
select is((pg_temp.call('u-admin', 'public.usage_breakdown(''city'', ''2026-06-01'', ''2026-06-01'')') -> 'rows' -> 0 ->> 'users')::int, 1, 'a city of one person is shown with its real count');
select is((pg_temp.call('u-admin', 'public.usage_overview(''2026-06-01'', ''2026-06-01'')') -> 'totals' ->> 'logins')::int, 1, 'the overview counts today''s raw sign-in');
select ok(pg_temp.call('u-admin', 'public.usage_overview(''2026-05-01'', ''2026-06-01'')')::text !~ ('203\.0\.113|' || tests.uid('x-senior')::text), 'the overview holds no IP and no user id');
select ok(pg_temp.call('u-admin', 'public.usage_breakdown(''city'', ''2026-05-01'', ''2026-06-01'')')::text !~ ('203\.0\.113|' || tests.uid('x-senior')::text || '|' || (select id from s)::text), 'the breakdown holds no IP, user id or session id');

-- per person: the second permission, one audit row per call, no IP in the metadata
create temp table n0 on commit drop as select count(*)::int as n from public.audit_log where action = 'usage.user_viewed';
select is((pg_temp.call('u-admin', format('public.usage_user_detail(%L, ''2026-05-01'', ''2026-06-01'')', tests.uid('x-senior'))) -> 'sessions' -> 0 ->> 'ip'), '203.0.113.77', 'the per-person view shows the full address');
select is((select count(*)::int from public.audit_log where action = 'usage.user_viewed') - (select n from n0), 1, 'one audit row per per-person read');
select is((select entity_id from public.audit_log where action = 'usage.user_viewed' order by seq desc limit 1), tests.uid('x-senior')::text, 'the audit row names the member');
select is((pg_temp.call('x-nat-officer', 'public.usage_recent_sessions(10)') -> 'items' -> 0 ->> 'city'), 'Bucharest', 'the National Secretary reads the recent sign-ins');
select is((select count(*)::int from public.audit_log where action = 'usage.user_viewed') - (select n from n0), 2, 'the recent sign-ins write one more audit row');
select is_empty($$ select 1 from public.audit_log where action = 'usage.user_viewed' and (metadata::text ~ '203\.0\.113|Bucharest' or summary::text ~ '203\.0\.113') $$, 'no address or city in the audit rows');
select is(pg_temp.err(format('select public.usage_user_detail(%L, ''2026-05-01'', ''2026-06-01'')', tests.uid('x-senior')), 'u-national-officer'), 'PT403:usageDb.errors.forbidden', 'the National Coordinator cannot read a person');
select is(pg_temp.err(format('select public.usage_user_detail(%L, ''2026-05-01'', ''2026-06-01'')', '00000000-0000-4000-8000-000000000000'), 'u-admin'), 'PT404:usageDb.errors.notFound', 'a subject that is not a member is not found');

select * from finish();
rollback;
