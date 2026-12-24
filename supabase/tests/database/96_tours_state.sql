-- M2g.10: role tips. Own rows only, the key allowlist, idempotence, reset, the refusal for locked accounts
-- and no direct table access.
begin;
select plan(24);
select tests.set_now('2026-06-01T00:00:00Z');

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

-- who may call
select ok(tests.throws_code('anon', 'select public.tours_seen_mine()', '42501'), 'anon cannot read the seen tours');
select ok(tests.throws_code('anon', 'select public.tours_mark_seen(array[''member''])', '42501'), 'anon cannot mark a tour seen');
select ok(tests.throws_code('anon', 'select public.tours_reset_mine()', '42501'), 'anon cannot reset the tours');
select ok(tests.throws_code('x-locked-suspended', 'select public.tours_seen_mine()', 'PT403'), 'a suspended account is refused (read)');
select ok(tests.throws_code('x-locked-pending', 'select public.tours_mark_seen(array[''member''])', 'PT403'), 'a pending account is refused (mark)');
select ok(tests.throws_code('x-locked-suspended', 'select public.tours_reset_mine()', 'PT403'), 'a suspended account is refused (reset)');

-- the allowlist
select is(internal.tour_keys(), array['member', 'active_dues', 'parent', 'ch_mc', 'ch_sec', 'ch_treas', 'ch_chairman', 'national', 'nat_treas', 'sysadmin', 'install'], 'the eleven keys');
select is(pg_temp.err('select public.tours_mark_seen(array[''member'', ''admin_everything''])', 'u-s01'), 'PT422:toursDb.errors.unknownKey', 'a key outside the allowlist is refused');
select is(pg_temp.err('select public.tours_mark_seen(''{}'')', 'u-s01'), 'PT422:toursDb.errors.keyCount', 'no keys is refused');
select is(pg_temp.err('select public.tours_mark_seen(null)', 'u-s01'), 'PT422:toursDb.errors.keyCount', 'null is refused');
select is(pg_temp.err('select public.tours_mark_seen(array[''member'', null])', 'u-s01'), 'PT422:toursDb.errors.unknownKey', 'a null key is refused');
select is(pg_temp.err('select public.tours_mark_seen(array_fill(''member''::text, array[21]))', 'u-s01'), 'PT422:toursDb.errors.keyCount', 'more than 20 keys is refused');
select is((select count(*)::int from public.tours_seen), 0, 'nothing was written by the refused calls');

-- mine / mark / idempotence
select is(pg_temp.call('u-s01', 'public.tours_seen_mine()'), '[]'::jsonb, 'a new person has seen nothing');
select is(pg_temp.call('u-s01', 'public.tours_mark_seen(array[''sysadmin'', ''member'', ''member''])'), '["member", "sysadmin"]'::jsonb, 'marking returns the seen keys in order, without duplicates');
select is(pg_temp.call('u-s01', 'public.tours_mark_seen(array[''member''])'), '["member", "sysadmin"]'::jsonb, 'a repeat is a no-op');
select is((select count(*)::int from public.tours_seen where user_id = tests.uid('u-s01')), 2, 'one row per key');

-- own rows only
select is(pg_temp.call('u-s02', 'public.tours_seen_mine()'), '[]'::jsonb, 'another person sees none of those rows');
select is(pg_temp.call('u-s02', 'public.tours_mark_seen(array[''parent''])'), '["parent"]'::jsonb, 'another person marks their own');
select is(pg_temp.call('u-s01', 'public.tours_seen_mine()'), '["member", "sysadmin"]'::jsonb, 'and the first person is unchanged');

-- no direct table access
select ok(tests.throws_code('u-s01', 'select * from public.tours_seen', '42501'), 'the table cannot be read directly');
select ok(tests.throws_code('u-s01', 'insert into public.tours_seen (user_id, tour_key) values (''00000000-0000-0000-0000-000000000001'', ''member'')', '42501'), 'the table cannot be written directly');

-- reset
select pg_temp.call('u-s01', 'public.tours_reset_mine()');
select is(pg_temp.call('u-s01', 'public.tours_seen_mine()'), '[]'::jsonb, 'reset forgets the caller''s rows');
select is(pg_temp.call('u-s02', 'public.tours_seen_mine()'), '["parent"]'::jsonb, 'and leaves the others alone');

select * from finish();
rollback;
