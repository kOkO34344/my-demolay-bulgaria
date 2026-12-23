-- Services (M4b.1): outbox claim, completion with backoff, and digests.
begin;
select plan(48);
select tests.set_now('2026-06-01T00:00:00Z');

delete from public.email_outbox;
delete from public.notification_prefs;

-- Deterministic rows: a label is the message key, so assertions read well.
create function pg_temp.q(p text, k text, cat text default 'announcements', mode text default 'immediate', age interval default '1 hour')
returns void language sql as $$
  insert into public.email_outbox (user_id, category, key, params, mode, created_at)
  values (tests.uid(p), cat, k, '{"n":1}', mode, internal.now() - age)
$$;
create function pg_temp.claim(w text default 'w1') returns jsonb language sql as $$
  select tests.rows_as('service', format('select * from public.outbox_claim(10, %L)', w))
$$;
create function pg_temp.keys_of(j jsonb) returns text[] language sql as $$
  select coalesce(array_agg(e ->> 'key' order by o), '{}') from jsonb_array_elements(j) with ordinality x(e, o)
$$;
create function pg_temp.done(k text, outcome text, err text default null, pid text default null, retry timestamptz default null)
returns int language sql as $$
  select (tests.rows_as('service', format('select public.outbox_complete(array[%L]::uuid[], %L, %L, %L, %L) as r',
    (select id from public.email_outbox where key = k), outcome, err, pid, retry)) -> 0 ->> 'r')::int
$$;
create function pg_temp.row_of(k text) returns public.email_outbox language sql as $$
  select * from public.email_outbox where key = k
$$;

select is((select language from public.members where user_id = tests.uid('u-parent')), 'en', 'the seed sets the parent to en');
select is((select count(*)::int from public.members where language <> 'bg' and user_id <> tests.uid('u-parent')), 0, 'every other persona is bg');

select pg_temp.q('u-member', 'k.old', 'announcements', 'immediate', '3 hours');
select pg_temp.q('u-parent', 'k.account', 'account', 'immediate', '1 hour');
select pg_temp.q('u-officer', 'k.digest', 'events', 'digest');
select pg_temp.q('u-officer', 'k.sent', 'events');
update public.email_outbox set state = 'sent' where key = 'k.sent';
select pg_temp.q('u-officer', 'k.future', 'events');
update public.email_outbox set next_attempt_at = internal.now() + interval '1 hour' where key = 'k.future';
select pg_temp.q('u-s05', 'k.noaddress', 'events', 'immediate', '2 hours');
update public.member_private set email = null where user_id = tests.uid('u-s05');
select pg_temp.q('u-s10', 'k.suspended', 'account', 'immediate', '30 minutes');

create temp table c1 on commit drop as select pg_temp.claim() as j;
select is(pg_temp.keys_of((select j from c1)), array['k.account', 'k.suspended', 'k.old'], 'only due immediate rows, account first, then oldest; a suspended member is not filtered out');
select is((select j -> 0 ->> 'email' from c1), (select email::text from public.member_private where user_id = tests.uid('u-parent')), 'the address comes from member_private');
select is((select j -> 0 ->> 'language' from c1), 'en', 'the parent gets en');
select is((select j -> 2 ->> 'language' from c1), 'bg', 'the member gets bg');
select is((select j -> 2 ->> 'attempts' from c1), '1', 'claiming counts the attempt');
select is((select (pg_temp.row_of('k.old')).locked_by), 'w1', 'the worker is recorded');
select is((select (pg_temp.row_of('k.old')).locked_until), internal.now() + interval '120 seconds', 'with a lease of two minutes');
select is((select (pg_temp.row_of('k.noaddress')).state || ' ' || (pg_temp.row_of('k.noaddress')).last_error), 'skipped no_address', 'a member without an address is skipped');
select is(pg_temp.claim('w2'), '[]'::jsonb, 'a locked row is not returned twice');
select tests.set_now('2026-06-01T00:03:00Z');
create temp table c2 on commit drop as select pg_temp.claim('w3') as j;
select is((select j -> 0 ->> 'attempts' from c2), '2', 'an expired lease is claimable again and counts again');

-- backoff: 1, 5, 15, 60 minutes, the fifth failure is final
delete from public.email_outbox;
select tests.set_now('2026-06-01T00:00:00Z');
select pg_temp.q('u-member', 'k.retry');
create function pg_temp.attempt(at timestamptz) returns text language plpgsql as $$
declare v public.email_outbox;
begin
  perform tests.set_now(at);
  if jsonb_array_length(pg_temp.claim()) <> 1 then
    return 'not claimed';
  end if;
  perform pg_temp.done('k.retry', 'transient', 'provider_500');
  v := pg_temp.row_of('k.retry');
  return v.state || ' ' || case when v.state = 'pending' then (extract(epoch from v.next_attempt_at - at)::int / 60)::text else '-' end;
end $$;
select is(pg_temp.attempt('2026-06-01T00:00:00Z'), 'pending 1', 'attempt 1 waits 1 minute');
select is(pg_temp.attempt('2026-06-01T00:01:00Z'), 'pending 5', 'attempt 2 waits 5 minutes');
select is(pg_temp.attempt('2026-06-01T00:06:00Z'), 'pending 15', 'attempt 3 waits 15 minutes');
select is(pg_temp.attempt('2026-06-01T00:21:00Z'), 'pending 60', 'attempt 4 waits 60 minutes');
select is(pg_temp.attempt('2026-06-01T01:21:00Z'), 'failed -', 'the fifth failure is final');
select is((pg_temp.row_of('k.retry')).last_error, 'provider_500', 'the error code is kept');

-- a worker that dies on every attempt never reports an outcome; the row still ends after five
delete from public.email_outbox;
select tests.set_now('2026-06-01T00:00:00Z');
select pg_temp.q('u-member', 'k.crash');
create function pg_temp.crash(n int) returns int language plpgsql as $$
declare v_claims int := 0;
begin
  for i in 1..n loop
    perform tests.set_now('2026-06-01T00:00:00Z'::timestamptz + make_interval(mins => 3 * i));
    v_claims := v_claims + jsonb_array_length(pg_temp.claim());
  end loop;
  return v_claims;
end $$;
select is(pg_temp.crash(8), 5, 'a row whose worker is lost every time is handed out five times');
select is((select (pg_temp.row_of('k.crash')).state || ' ' || (pg_temp.row_of('k.crash')).last_error), 'failed worker_lost', 'and then fails');
select is((pg_temp.row_of('k.crash')).locked_until, null, 'without a lease');

delete from public.email_outbox;
select tests.set_now('2026-06-01T00:00:00Z');
select pg_temp.q('u-member', k) from unnest(array['k.perm', 'k.skip', 'k.sent', 'k.rel', 'k.rel2']) k;
select pg_temp.claim();
select pg_temp.done('k.perm', 'permanent', repeat('x', 200));
select is((pg_temp.row_of('k.perm')).state || ' ' || char_length((pg_temp.row_of('k.perm')).last_error), 'failed 80', 'permanent fails at once and the error is cut to 80 characters');
select pg_temp.done('k.skip', 'skipped', 'no_provider');
select is((pg_temp.row_of('k.skip')).state, 'skipped', 'skipped');
select pg_temp.done('k.sent', 'sent', null, 'msg-1');
select is((select state || ' ' || provider_id || ' ' || coalesce(locked_by, '-') || ' ' || (sent_at = internal.now())::text from public.email_outbox where key = 'k.sent'),
  'sent msg-1 - true', 'sent records the provider id, the time and clears the lock');
select pg_temp.done('k.rel', 'release', null, null, '2026-06-02T00:00:00Z');
select is((select state || ' ' || attempts || ' ' || next_attempt_at::text from public.email_outbox where key = 'k.rel'),
  'pending 0 ' || '2026-06-02T00:00:00Z'::timestamptz::text, 'release gives the attempt back and honours p_retry_at');
select pg_temp.done('k.rel2', 'release');
select is((pg_temp.row_of('k.rel2')).next_attempt_at, internal.now() + interval '5 minutes', 'release waits five minutes by default');
select is(pg_temp.done('k.sent', 'permanent'), 0, 'a non-pending row does not change');
select is((pg_temp.row_of('k.sent')).state, 'sent', 'and stays sent');
select ok(tests.throws_code('service', 'select public.outbox_complete(array[]::uuid[], ''lost'')', 'PT422'), 'a bad outcome is PT422');

-- digests
delete from public.email_outbox;
select tests.set_prefs('u-member', '{"digest":"daily"}');
select tests.set_prefs('u-parent', '{"digest":"daily"}');
select tests.set_prefs('u-officer', '{"digest":"weekly"}');
select tests.set_prefs('u-advisor', '{"digest":"off"}');
select tests.set_prefs('u-s05', '{"digest":"daily"}');
select pg_temp.q('u-member', 'd.m' || lpad(i::text, 2, '0'), 'events', 'digest', make_interval(mins => 100 - i)) from generate_series(1, 35) i;
select pg_temp.q('u-parent', 'd.parent', 'events', 'digest', '1 minute');
select pg_temp.q('u-officer', 'd.officer', 'events', 'digest');
select pg_temp.q('u-advisor', 'd.off', 'events', 'digest');
select pg_temp.q('u-s05', 'd.noaddress', 'events', 'digest');

select ok(tests.throws_code('service', 'select * from public.outbox_claim_digests(''monthly'')', 'PT422'), 'an unknown period is PT422');
create temp table d1 on commit drop as select tests.rows_as('service', 'select * from public.outbox_claim_digests(''daily'')') as j;
select is((select array_agg(e ->> 'user_id' order by o) from d1, jsonb_array_elements(j) with ordinality x(e, o)),
  array[tests.uid('u-member')::text, tests.uid('u-parent')::text], 'one row per due daily member, oldest first');
select is((select jsonb_array_length(j -> 0 -> 'ids') || ' ' || jsonb_array_length(j -> 0 -> 'items') from d1), '30 30', 'at most 30 items per digest');
select is((select tests.keys(j -> 0 -> 'items' -> 0) from d1), array['category', 'createdAt', 'id', 'key', 'params'], 'item shape');
select is((select (j -> 0 -> 'items' -> 0 ->> 'key') || ' ' || (j -> 1 ->> 'language') from d1), 'd.m01 en', 'oldest item first, the parent in en');
select is((select (pg_temp.row_of('d.off')).mode), 'immediate', 'a digest row of a member who turned the digest off becomes immediate');
select is((select (pg_temp.row_of('d.noaddress')).state || ' ' || (pg_temp.row_of('d.noaddress')).last_error), 'skipped no_address', 'a digest member without an address is skipped');
select is((select jsonb_array_length(tests.rows_as('service', 'select * from public.outbox_claim_digests(''daily'')') -> 0 -> 'ids')), 5,
  'the rest comes in a later call; claimed rows stay locked');
select is((select array_agg(e ->> 'user_id') from jsonb_array_elements(tests.rows_as('service', 'select * from public.outbox_claim_digests(''weekly'')')) e),
  array[tests.uid('u-officer')::text], 'weekly returns only weekly members');

delete from public.email_outbox;
select pg_temp.q('u-member', 'd.crash', 'events', 'digest');
update public.email_outbox set attempts = 5, last_error = 'provider_500' where key = 'd.crash';
select is(tests.rows_as('service', 'select * from public.outbox_claim_digests(''daily'')'), '[]'::jsonb, 'a digest row out of attempts is not handed out');
select is((select (pg_temp.row_of('d.crash')).state || ' ' || (pg_temp.row_of('d.crash')).last_error), 'failed provider_500', 'it fails and keeps its last error');

-- a retry run takes only the rows an earlier run touched: released, failed or lost
delete from public.email_outbox;
select tests.set_now('2026-06-01T00:00:00Z');
select tests.set_prefs('u-officer', '{"digest":"daily"}');
-- as notify_users writes them: next_attempt_at equals created_at
create function pg_temp.fresh(p text, k text) returns void language sql as $$
  insert into public.email_outbox (user_id, category, key, params, mode, created_at, next_attempt_at)
  values (tests.uid(p), 'events', k, '{"n":1}', 'digest', internal.now() - interval '1 hour', internal.now() - interval '1 hour')
$$;
create function pg_temp.digests(retry boolean) returns jsonb language sql as $$
  select tests.rows_as('service', format('select * from public.outbox_claim_digests(''daily'', 25, ''w'', 300, %L)', retry))
$$;
create function pg_temp.ids_of(j jsonb, p text) returns jsonb language sql as $$
  select e -> 'ids' from jsonb_array_elements(j) e where e ->> 'user_id' = tests.uid(p)::text
$$;
select pg_temp.fresh('u-member', 'r.released');
select pg_temp.fresh('u-parent', 'r.failed');
select pg_temp.fresh('u-officer', 'r.lost');
select is(pg_temp.digests(true), '[]'::jsonb, 'a fresh row is not claimed by a retry run');
create temp table r1 on commit drop as select pg_temp.digests(false) as j;
select is((select jsonb_array_length(j) from r1), 3, 'the run of the period claims them');
select pg_temp.done('r.released', 'release', 'daily_cap', null, '2026-06-01T00:10:00Z');
select pg_temp.done('r.failed', 'transient', 'http_500');
-- r.lost: no outcome, the lease of five minutes runs out
select tests.set_now('2026-06-01T01:00:00Z');
select pg_temp.fresh('u-member', 'r.new');
create temp table r2 on commit drop as select pg_temp.digests(true) as j;
select is((select jsonb_array_length(j) from r2), 3, 'released, failed and lost rows are claimed again');
select is((select pg_temp.ids_of(j, 'u-member') from r2), (select pg_temp.ids_of(j, 'u-member') from r1),
  'the released digest has the same rows, without the new one, so the same idempotency key');
select is((select pg_temp.ids_of(j, 'u-parent') from r2), (select pg_temp.ids_of(j, 'u-parent') from r1), 'so has the failed one');
select is((select pg_temp.ids_of(j, 'u-officer') from r2), (select pg_temp.ids_of(j, 'u-officer') from r1), 'and the lost one');
select is((pg_temp.row_of('r.new')).attempts, 0, 'the new row was left alone');
select is(jsonb_array_length(pg_temp.ids_of(pg_temp.digests(false), 'u-member')), 1, 'and waits for the run of its period');

select * from finish();
rollback;
