-- Preference RPCs: defaults, validation (PT422 with detail.field), persistence, isolation, locked users.
begin;
select plan(24);

create function pg_temp.call(p text, q text) returns jsonb language sql as $$ select tests.rows_as(p, q) -> 0 -> 'v' $$;
create function pg_temp.prefs(p_digest text default 'off', p_drop text default null, p_bad jsonb default null) returns jsonb language sql as $$
  select jsonb_build_object('categories',
           coalesce((select jsonb_object_agg(k, case when p_bad is not null and k = 'events' then p_bad else jsonb_build_object('inApp', true, 'email', false) end)
                       from jsonb_object_keys((internal.default_notification_prefs()) -> 'categories') k where k is distinct from p_drop), '{}'::jsonb),
         'digest', p_digest)
$$;

-- defaults and stored values
select is(pg_temp.call('u-p01', 'select public.notification_preferences_get() as v'), internal.default_notification_prefs(), 'a user without a row gets the defaults');
select is(tests.keys(pg_temp.call('u-p01', 'select public.notification_preferences_get() as v')), array['categories', 'digest'], 'preferences have exactly {categories, digest}');
select is(pg_temp.call('u-s05', 'select public.notification_preferences_get() as v') -> 'categories' -> 'announcements', '{"inApp": false, "email": true}'::jsonb, 'a stored per-category value is returned');
select is(pg_temp.call('u-s09', 'select public.notification_preferences_get() as v') ->> 'digest', 'daily', 'a stored digest is returned');
select is(pg_temp.call('u-s08', 'select public.notification_preferences_get() as v') -> 'categories' -> 'announcements' ->> 'email', 'false', 'u-s08 has announcements e-mail off');

-- validation
select ok(tests.throws_code('u-p01', format('select public.notification_preferences_update(%L::jsonb)', pg_temp.prefs('off', 'events')), 'PT422', 'comms.errors.invalidPreferences'), 'a missing category is rejected');
select ok(tests.throws_code('u-p01', format('select public.notification_preferences_update(%L::jsonb)', pg_temp.prefs('monthly')), 'PT422', 'comms.errors.invalidDigest'), 'digest monthly is rejected');
select ok(tests.throws_code('u-p01', format('select public.notification_preferences_update(%L::jsonb)', pg_temp.prefs('off', null, '{"inApp":"yes","email":false}')), 'PT422', 'comms.errors.invalidPreferences'), 'a non-boolean channel is rejected');
select ok(tests.throws_code('u-p01', format('select public.notification_preferences_update(%L::jsonb)', pg_temp.prefs('off', null, '{"inApp":true}')), 'PT422', 'comms.errors.invalidPreferences'), 'a missing channel is rejected');
select ok(tests.throws_code('u-p01', $$ select public.notification_preferences_update('[]'::jsonb) $$, 'PT422', 'comms.errors.invalidPreferences'), 'a non-object is rejected');
select ok(tests.throws_code('u-p01', $$ select public.notification_preferences_update(null) $$, 'PT422', 'comms.errors.invalidPreferences'), 'null is rejected');
select is((select count(*)::int from public.notification_prefs where user_id = tests.uid('u-p01')), 0, 'rejected updates stored nothing');

-- the detail names the field
create function pg_temp.detail_of(p text, q text) returns text language plpgsql as $$
declare v text;
begin
  perform tests.as_persona(p);
  begin
    execute q;
  exception when others then
    get stacked diagnostics v = pg_exception_detail;
    perform tests.reset();
    return v;
  end;
  perform tests.reset();
  return null;
end $$;
select is(pg_temp.detail_of('u-p01', format('select public.notification_preferences_update(%L::jsonb)', pg_temp.prefs('monthly')))::jsonb ->> 'field', 'digest', 'the error detail names the digest field');
select is(pg_temp.detail_of('u-p01', format('select public.notification_preferences_update(%L::jsonb)', pg_temp.prefs('off', 'events')))::jsonb ->> 'field', 'categories.events', 'the error detail names the missing category');

-- persistence, normalization and isolation
select is(pg_temp.call('u-p01', format('select public.notification_preferences_update(%L::jsonb) as v', pg_temp.prefs('weekly'))), pg_temp.prefs('weekly'), 'update returns the stored value');
select is(pg_temp.call('u-p01', 'select public.notification_preferences_get() as v'), pg_temp.prefs('weekly'), 'the update persisted');
select is((select count(*)::int from public.notification_prefs where user_id = tests.uid('u-p01')), 1, 'one row exists after the update');
select is(pg_temp.call('u-p01', format('select public.notification_preferences_update(%L::jsonb) as v', (pg_temp.prefs('off') #- '{categories,events}') || jsonb_build_object('categories', (pg_temp.prefs('off') -> 'categories') || '{"events":{"inApp":true,"email":true,"x":1}}'))) -> 'categories' -> 'events', '{"inApp": true, "email": true}'::jsonb, 'unknown keys inside a channel are dropped');
select tests.set_prefs('u-s01', '{"digest":"daily"}');
select is(pg_temp.call('u-s03', 'select public.notification_preferences_update(' || quote_literal(pg_temp.prefs('weekly')::text) || '::jsonb) -> ''digest'' as v'), '"weekly"'::jsonb, 'u-s03 updates its own preferences');
select is((select digest from public.notification_prefs where user_id = tests.uid('u-s01')), 'daily', 'u-s03 did not change u-s01''s preferences');
select is(pg_temp.call('u-s03', 'select count(*)::int as v from public.notification_prefs where user_id = tests.uid(''u-s01'')'), '0'::jsonb, 'u-s03 cannot read u-s01''s preferences row');
select ok(tests.throws_code('u-s03', $$ update public.notification_prefs set digest = 'off' where user_id = tests.uid('u-s03') $$, '42501'), 'preferences cannot be written directly');
select ok(tests.throws_code('u-s10', 'select public.notification_preferences_get()', 'PT403', 'dbCore.errors.forbidden'), 'a suspended user cannot read preferences through the RPC');
select ok(tests.throws_code('anon', 'select public.notification_preferences_get()', '42501'), 'anon cannot call the preference RPCs');

select * from finish();
rollback;
