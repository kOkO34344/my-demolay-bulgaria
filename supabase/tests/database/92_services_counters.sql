-- Services (M4b.1): budget counters in hour and day windows, without raising at the limit.
begin;
select plan(21);
select tests.set_now('2026-06-01T10:15:00Z');

create function pg_temp.take(kind text, subj text, max int, unit text default 'hour') returns jsonb language sql as $$
  select tests.rows_as('service', format('select public.service_counter_take(%L, %L, %s, %L) as r', kind, subj, coalesce(max::text, 'null'), unit)) -> 0 -> 'r'
$$;

select is(tests.keys(pg_temp.take('sms_number', 'a', 2)), array['allowed', 'hits', 'max', 'resetsAt'], 'the answer shape');
select is(pg_temp.take('sms_number', 'a', 2) ->> 'allowed', 'true', 'the second call of two is allowed');
select is(pg_temp.take('sms_number', 'a', 2), '{"allowed":false,"hits":2,"max":2,"resetsAt":"2026-06-01T11:00:00.000Z"}'::jsonb, 'the third is refused without raising and counts nothing');
select is(pg_temp.take('sms_number', 'b', 2) ->> 'allowed', 'true', 'another subject has its own budget');
select is(pg_temp.take('invite', 'a', 2) ->> 'allowed', 'true', 'another kind has its own budget');
select tests.set_now('2026-06-01T11:00:00Z');
select is(pg_temp.take('sms_number', 'a', 2) ->> 'hits', '1', 'a new hour starts again');

select is(pg_temp.take('email_day_total', 'all', 1, 'day') ->> 'resetsAt', '2026-06-02T00:00:00.000Z', 'a day window ends at UTC midnight');
select tests.set_now('2026-06-01T23:59:00Z');
select is(pg_temp.take('email_day_total', 'all', 1, 'day') ->> 'allowed', 'false', 'the same day is still spent');
select tests.set_now('2026-06-02T00:00:00Z');
select is(pg_temp.take('email_day_total', 'all', 1, 'day') ->> 'allowed', 'true', 'the next day is free again');
select is(pg_temp.take('blocked', 'x', 0), '{"allowed":false,"hits":0,"max":0,"resetsAt":"2026-06-02T01:00:00.000Z"}'::jsonb, 'a budget of zero refuses the first call');

select is_empty($$ select key from public.service_counters where key !~ '^[0-9a-f]{64}$' $$, 'keys are hashes');
select pg_temp.take('fn_ip', 'someone@example.org', 5);
select is_empty($$ select key from public.service_counters where key like '%someone%' or key like '%@%' $$, 'no address in the table');
select is((select count(*)::int from public.service_counters where key = encode(sha256(convert_to('fn_ip:someone@example.org', 'utf8')), 'hex')), 1, 'the key is sha256 of kind and subject');

select ok(tests.throws_code('service', 'select public.service_counter_take(''k'', ''s'', 1, ''week'')', 'PT422'), 'an unknown unit is PT422');
select ok(tests.throws_code('service', 'select public.service_counter_take(''k'', ''s'', -1)', 'PT422'), 'a negative max is PT422');
select ok(tests.throws_code('service', 'select public.service_counter_take(''k'', ''s'', null)', 'PT422'), 'a null max is PT422');
select ok(tests.throws_code('service', 'select public.service_counter_take(''k'', '''', 1)', 'PT422'), 'an empty subject is PT422');
select ok(tests.throws_code('service', 'select public.service_counter_take(null, ''s'', 1)', 'PT422'), 'a null kind is PT422');

select pg_temp.take('invite_token', 'r', 1, 'day');
select tests.rows_as('service', 'select public.service_counter_release(''invite_token'', ''r'', ''day'') as r');
select is(pg_temp.take('invite_token', 'r', 1, 'day') ->> 'allowed', 'true', 'a released hit can be taken again');
select tests.rows_as('service', 'select public.service_counter_release(''invite_token'', ''none'', ''day'') as r');
select is(pg_temp.take('invite_token', 'none', 1, 'day') ->> 'hits', '1', 'releasing nothing leaves the count at zero');
select ok(tests.throws_code('service', 'select public.service_counter_release(''k'', ''s'', ''week'')', 'PT422'), 'releasing with an unknown unit is PT422');

select * from finish();
rollback;
