-- M2g.1: recording sessions and events. Full IP for adults, minors and members with no birth date; the account
-- must be active; ten sessions an hour; the snapshot survives a chapter move; events need the caller's own young
-- session, at most 20 a call, and unknown codes are dropped.
begin;
select plan(19);
select tests.set_now('2026-06-01T10:00:00Z');

create function pg_temp.rec(p text, ip text) returns uuid language sql as $$
  select internal.usage_record_session(tests.uid(p), ip::inet, 'BG', 'Sofia City', 'Sofia', 42.6977, 23.3219, 'Firefox', 'desktop')
$$;
create function pg_temp.err(q text, p text default null) returns text language plpgsql as $$
declare v_state text; v_msg text;
begin
  if p is not null then perform tests.as_persona(p); end if;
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

-- an adult, a minor and a member with no birth date: the full address each time
update public.member_private set birth_date = null where user_id = tests.uid('u-s05');
create temp table s on commit drop as
  select 'adult' as who, pg_temp.rec('x-adult-member', '192.0.2.10') as id
  union all select 'minor', pg_temp.rec('u-member', '2001:db8::7')
  union all select 'nobirth', pg_temp.rec('u-s05', '198.51.100.20');
select is((select host(ip) from public.usage_sessions where id = (select id from s where who = 'adult')), '192.0.2.10', 'an adult''s full address is stored');
select is((select host(ip) from public.usage_sessions where id = (select id from s where who = 'minor')), '2001:db8::7', 'a minor''s full address is stored');
select is((select host(ip) from public.usage_sessions where id = (select id from s where who = 'nobirth')), '198.51.100.20', 'the address of a member with no birth date is stored');
select is((select bool_or(ip_truncated) from public.usage_sessions where id in (select id from s)), false, 'no address is truncated');
select is((select is_minor from public.usage_sessions where id = (select id from s where who = 'adult')), false, 'an adult is not a minor');
select is((select is_minor from public.usage_sessions where id = (select id from s where who = 'minor')), true, 'a member under 18 is a minor');
select is((select is_minor from public.usage_sessions where id = (select id from s where who = 'nobirth')), true, 'an unknown birth date counts as a minor');
select is((select lat from public.usage_sessions where id = (select id from s where who = 'adult')), 42.70::numeric(5,2), 'coordinates are rounded to two decimals');

-- refusals
select is(pg_temp.err('select pg_temp.rec(''u-s10'', ''192.0.2.1'')'), 'PT403:usageDb.errors.forbidden', 'a suspended member is refused');
select is(pg_temp.err('select pg_temp.rec(''u-s05'', ''192.0.2.1'') from generate_series(1, 10)'), 'PT409:usageDb.errors.rateLimited', 'the eleventh session in an hour is refused');

-- the snapshot survives a chapter move
update public.members set chapter_id = (select chapter_id from public.members where user_id = tests.uid('u-p01'))
 where user_id = tests.uid('x-adult-member');
select isnt((select chapter_id from public.usage_sessions where id = (select id from s where who = 'adult')),
  (select chapter_id from public.members where user_id = tests.uid('x-adult-member')), 'the session keeps the chapter it had at sign-in');

-- events
select is((tests.rows_as('u-member', format('select public.record_usage_events(%L, %L) as n', (select id from s where who = 'minor'),
  '[{"kind":"page","key":"news"},{"kind":"feature","key":"resourceDownload"},{"kind":"page","key":"https://example.org/?q=x"},{"kind":"page","key":"nope"}]')) -> 0 ->> 'n')::int,
  2, 'own session: the known codes are stored and the others dropped');
select is((select count(*)::int from public.usage_events where session_id = (select id from s where who = 'minor')), 2, 'two rows stored');
select is_empty($$ select 1 from public.usage_events e where char_length(e.feature_key) > 40 or e.feature_key ~ '[/?:=]' $$, 'no stored event holds more than a code');
select is((select is_minor from public.usage_events where session_id = (select id from s where who = 'minor') limit 1), true, 'an event carries the minor flag of its session');
select is(pg_temp.err(format('select public.record_usage_events(%L, ''[{"kind":"page","key":"news"}]'')', (select id from s where who = 'adult')), 'u-member'),
  'PT403:usageDb.errors.forbidden', 'another member''s session is refused');
select is(pg_temp.err(format('select public.record_usage_events(%L, %L)', (select id from s where who = 'minor'),
  (select jsonb_agg(jsonb_build_object('kind', 'page', 'key', 'news')) from generate_series(1, 21))), 'u-member'),
  'PT409:usageDb.errors.rateLimited', '21 events in one call are refused');
select tests.set_now('2026-06-02T10:00:01Z');
select is(pg_temp.err(format('select public.record_usage_events(%L, ''[{"kind":"page","key":"news"}]'')', (select id from s where who = 'minor')), 'u-member'),
  'PT403:usageDb.errors.forbidden', 'a session older than 24 hours is refused');
select ok(tests.throws_code('anon', format('select public.record_usage_events(%L, ''[]'')', (select id from s where who = 'minor')), '42501'), 'anon cannot post events');

select * from finish();
rollback;
