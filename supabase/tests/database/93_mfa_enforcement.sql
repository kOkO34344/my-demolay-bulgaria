-- Two-step sign-in (20260101930420_mfa_enforcement.sql): with the switch on, a high-privilege user whose session is not
-- aal2 holds only the grants of a plain member; at aal2 nothing changes. Other users, other uids and calls without a user
-- session are never touched. The aal claim is set with tests.set_aal.
begin;
select plan(37);

select tests.set_now('2026-06-01T00:00:00Z');

create function pg_temp.can(p text, aal text, perm text) returns boolean language plpgsql as $$
declare r jsonb;
begin
  perform tests.set_aal(aal);
  r := tests.rows_as(p, format('select app.can_anywhere(%L) as v', perm));
  perform tests.set_aal('');
  return (r -> 0 ->> 'v')::boolean;
end $$;
create function pg_temp.call(p text, aal text, q text) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  perform tests.set_aal(aal);
  r := tests.rows_as(p, format('select (%s) as r', q)) -> 0 -> 'r';
  perform tests.set_aal('');
  return r;
end $$;
create function pg_temp.throws(p text, aal text, q text, code text) returns boolean language plpgsql as $$
declare r boolean;
begin
  perform tests.set_aal(aal);
  r := tests.throws_code(p, q, code);
  perform tests.set_aal('');
  return r;
end $$;

-- ---- the required set ---------------------------------------------------------------------------------------------
select is(internal.mfa_required_roles(), array['sysadmin', 'exec_director', 'nat_rep', 'nat_mc', 'nat_sec', 'nat_coord', 'nat_treas'],
  'the required roles: sysadmin and every national role except advisor');
select is(internal.mfa_required_permissions(), array['person.read', 'system.manage', 'integration.manage'], 'the required permissions');
select is(internal.mfa_required(tests.uid('u-admin')), true, 'a system administrator needs the second step');
select is(internal.mfa_required(tests.uid('u-national-officer')), true, 'a national coordinator needs the second step');
select is(internal.mfa_required(tests.uid('x-nat-officer')), true, 'a national secretary needs the second step');
select is(internal.mfa_required(tests.uid('u-advisor')), false, 'a chapter chairman does not');
select is(internal.mfa_required(tests.uid('x-adult-member')), false, 'a member without roles does not');
select is(internal.mfa_required(null), false, 'nobody does not');
select ok(not exists (select 1 from app.roles r where r.level = 'national' and r.code <> 'advisor' and r.code <> all (internal.mfa_required_roles())),
  'every national role but advisor is in the required set');

-- ---- the switch is off by default: nothing changes -------------------------------------------------------------------
select is(internal.mfa_enforced(), false, 'enforcement is off without the settings row');
select is(pg_temp.can('u-admin', 'aal1', 'system.manage'), true, 'switch off: an aal1 administrator keeps system.manage');
select is(pg_temp.can('u-admin', '', 'system.manage'), true, 'switch off: a session without the aal claim keeps it too');

-- ---- switch on -----------------------------------------------------------------------------------------------------------
insert into internal.settings (key, value) values ('mfa_enforcement', 'on');
select is(internal.mfa_enforced(), true, 'the switch reads on');

select is(pg_temp.can('u-admin', 'aal1', 'system.manage'), false, 'aal1: the administrator no longer holds system.manage');
select is(pg_temp.can('u-admin', '', 'system.manage'), false, 'no aal claim counts as aal1 (fail closed)');
select is(pg_temp.can('u-admin', 'aal2', 'system.manage'), true, 'aal2: the administrator holds system.manage');
select is(pg_temp.can('u-admin', 'aal1', 'feed.read'), true, 'aal1: the member-type grants stay (feed.read)');
select is(pg_temp.can('u-national-officer', 'aal1', 'post.publish'), false, 'aal1: a national coordinator cannot publish a national post');
select is(pg_temp.can('u-national-officer', 'aal2', 'post.publish'), true, 'aal2: the national coordinator can');
select is(pg_temp.can('u-advisor', 'aal1', 'post.create'), true, 'a chapter chairman is not held back at aal1');
select is(pg_temp.can('u-advisor', 'aal1', 'event.create'), true, 'a chapter chairman can still create events at aal1');

-- a special assignment of a required permission makes a plain member a required user
insert into app.special_assignable_permissions (permission) values ('person.read') on conflict do nothing;
insert into public.special_assignments (user_id, permission, scope_level, starts_at, ends_at, assigned_by, reason)
values (tests.uid('x-adult-member'), 'person.read', 'national', '2026-05-01T00:00:00Z', '2026-07-01T00:00:00Z', tests.uid('u-admin'), 'A valid reason');
select is(internal.mfa_required(tests.uid('x-adult-member')), true, 'a special assignment of person.read makes the member a required user');
select is(pg_temp.can('x-adult-member', 'aal1', 'person.read'), false, 'aal1: the special grant is not usable');
select is(pg_temp.can('x-adult-member', 'aal2', 'person.read'), true, 'aal2: it is');

-- an RLS policy follows: the administrator sees another member's special assignment only at aal2
select is((pg_temp.call('u-admin', 'aal1', format('select count(*) from public.special_assignments_v where user_id = %L', tests.uid('x-adult-member'))) #>> '{}')::int, 0,
  'aal1: the administrator sees no special assignment of another member');
select is((pg_temp.call('u-admin', 'aal2', format('select count(*) from public.special_assignments_v where user_id = %L', tests.uid('x-adult-member'))) #>> '{}')::int,
  (select count(*)::int from public.special_assignments where user_id = tests.uid('x-adult-member')),
  'aal2: the administrator sees it');

-- other uids and sessions without a user are not touched
select is(internal.can_for(tests.uid('u-admin'), 'system.manage', '{}', internal.now()), true, 'a check for another uid outside a user session is unchanged');
select ok(tests.throws_code('u-advisor', format('select internal.can_for(%L, ''system.manage'', ''{}'', internal.now())', tests.uid('u-admin')), '42501'),
  'authenticated cannot call the internal helper');

-- ---- mfa_status ---------------------------------------------------------------------------------------------------------
select is(pg_temp.call('u-admin', 'aal1', 'public.mfa_status()'), jsonb_build_object('required', true, 'enforced', true, 'enrolled', false, 'level', 'aal1'),
  'mfa_status at aal1: required, enforced, not enrolled');
select is(pg_temp.call('u-advisor', 'aal1', 'public.mfa_status()') ->> 'required', 'false', 'mfa_status for a chapter chairman: not required');
select ok(tests.throws_code('anon', 'select public.mfa_status()', '42501'), 'anon cannot call mfa_status');

-- ---- mfa_reset ----------------------------------------------------------------------------------------------------------
select ok(pg_temp.throws('u-admin', 'aal1', format('select public.mfa_reset(%L, ''Lost the phone'')', tests.uid('x-adult-member')), 'PT403'),
  'aal1: the administrator cannot reset factors');
select ok(pg_temp.throws('u-advisor', 'aal2', format('select public.mfa_reset(%L, ''Lost the phone'')', tests.uid('x-adult-member')), 'PT403'),
  'a chapter chairman cannot reset factors');
select ok(pg_temp.throws('u-admin', 'aal2', format('select public.mfa_reset(%L, ''Lost the phone'')', tests.uid('u-admin')), 'PT422'),
  'an administrator cannot reset their own factors this way');
select ok(pg_temp.throws('u-admin', 'aal2', format('select public.mfa_reset(%L, ''x'')', tests.uid('x-adult-member')), 'PT422'),
  'a reason is required');
select is(pg_temp.call('u-admin', 'aal2', format('public.mfa_reset(%L, ''Lost the phone'')', tests.uid('x-adult-member'))) ->> 'userId', tests.uid('x-adult-member')::text,
  'aal2: the administrator resets another user''s factors');
select is((select count(*)::int from public.audit_log where action = 'mfa.reset' and subject_user_id = tests.uid('x-adult-member')), 1, 'one mfa.reset audit row');

select * from finish();
rollback;
