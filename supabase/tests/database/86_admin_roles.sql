-- Admin roles: assign_role, end_role, check_assign_role (public) and internal.check_assign_role.
-- Only the system administrator holds role.assign, so every success case runs as u-admin and the
-- denial cases run as the chapter and national roles. The escalation, target_outranks and
-- scope_not_covered paths cannot be reached through the public RPC (a system assigner skips the rank
-- checks and nobody else may call it): they are tested by calling internal.check_assign_role as the
-- owner with a transaction-local synthetic grant (an app.role_grants row giving a role role.assign),
-- all rolled back with the test.
begin;
select plan(83);

select tests.set_now('2026-06-01T00:00:00Z');

create function pg_temp.hint(p text, q text) returns text language plpgsql as $$
declare v text;
begin
  perform tests.as_persona(p);
  begin
    execute q;
  exception when others then
    get stacked diagnostics v = pg_exception_hint;
    perform tests.reset();
    return v;
  end;
  perform tests.reset();
  return null;
end $$;
create function pg_temp.call(p text, q text) returns jsonb language sql as $$
  select tests.rows_as(p, format('select (%s) as r', q)) -> 0 -> 'r'
$$;
create function pg_temp.commit_check(q text) returns text language plpgsql as $$
begin
  execute q;
  set constraints all immediate;
  set constraints all deferred;
  return 'ok';
exception when others then
  set constraints all deferred;
  return sqlerrm;
end $$;
create function pg_temp.assign(target text, role text, ch text default 'c0a00000-0000-4000-8000-000000000001', reason text default 'A valid reason', req text default 'null') returns text language sql as $$
  select format($f$ select public.assign_role(tests.uid(%L), %L, '{"level":"chapter","chapterIds":["%s"]}', %L, %s) $f$, target, role, ch, reason, req)
$$;

-- ---- anon and tables ------------------------------------------------------------------------------
select ok(tests.throws_code('anon', pg_temp.assign('u-s01', 'ch_jc'), '42501'), 'anon cannot call assign_role');
select ok(tests.throws_code('anon', $$ select public.end_role(gen_random_uuid(), 'A valid reason') $$, '42501'), 'anon cannot call end_role');
select ok(tests.throws_code('anon', $$ select * from public.role_assignments_v $$, '42501'), 'anon cannot read role_assignments_v');
select ok(tests.throws_code('u-admin', $$ insert into public.role_assignments (user_id, role, scope_level, source) values (tests.uid('x-adult-member'), 'nat_mc', 'national', 'manual') $$, '42501'),
  'a direct insert into role_assignments is refused (no write grant)');

-- ---- success as the system administrator ------------------------------------------------------------
create temp table assigned on commit drop as
select pg_temp.call('u-admin', pg_temp.assign('x-adult-member', 'ch_jc')) as r;
select is(tests.keys((select r from assigned)), array['assignedAt','assignedBy','endedAt','id','mappingId','reason','role','scope','source','userId'],
  'assign_role returns the RoleAssignment keys');
select is((select r ->> 'source' from assigned), 'manual', 'the new row is a manual assignment');
select is((select r -> 'scope' from assigned), '{"level":"chapter","chapterIds":["c0a00000-0000-4000-8000-000000000001"]}'::jsonb, 'the scope is chapter ch-1');
select is((select count(*)::int from public.role_assignments where user_id = tests.uid('x-adult-member') and role = 'ch_jc' and ended_at is null), 1, 'one open ch_jc row');
select is((select count(*)::int from public.audit_log where action = 'role.assigned' and entity_type = 'role_assignment' and subject_user_id = tests.uid('x-adult-member')), 1,
  'one role.assigned audit row (entity role_assignment)');
select is((select entity_id from public.audit_log where action = 'role.assigned' and subject_user_id = tests.uid('x-adult-member')), tests.uid('x-adult-member')::text, 'the audit entity id is the member (the guard key)');
select ok(tests.notified(tests.uid('x-adult-member'), 'messages.notifications.roleChanged'), 'the target is notified (roleChanged)');
select ok(not tests.notified(tests.uid('u-admin'), 'messages.notifications.roleChanged'), 'the actor is not notified');
select is(pg_temp.commit_check('select 1'), 'ok', 'the commit-time audit guard accepts the audited write');
select is((select count(*)::int from public.audit_log where metadata::text ~* '@|\+359') , 0, 'no audit metadata holds an e-mail or phone');

-- a mapping row and a manual row coexist
select is((select count(*)::int from public.role_assignments where user_id = tests.uid('u-treasurer') and role = 'ch_treas' and ended_at is null), 2,
  'u-treasurer holds a mapping row and a manual row of the same role');

-- ---- denial per persona ------------------------------------------------------------------------------
select ok(tests.throws_code('u-s01', pg_temp.assign('x-adult-member', 'ch_jc'), 'PT404', 'dbCore.errors.notFound'), 'u-s01 cannot see the target: PT404');
select is(pg_temp.hint('u-s12', pg_temp.assign('x-senior', 'ch_jc')), 'permission_denied', 'u-s12 (chairman) sees the target but may not assign: permission_denied');
select is(pg_temp.hint('u-officer', pg_temp.assign('x-senior', 'ch_jc')), 'permission_denied', 'u-officer: permission_denied');
select is(pg_temp.hint('u-national-officer', pg_temp.assign('x-senior', 'ch_jc')), 'permission_denied', 'u-national-officer: permission_denied');
select ok(tests.throws_code('x-ch2-chairman', pg_temp.assign('x-senior', 'ch_jc'), 'PT404'), 'x-ch2-chairman cannot see a ch-1 member: PT404');
select ok(tests.throws_code('x-nat-officer', pg_temp.assign('x-senior', 'ch_jc'), 'PT403'), 'x-nat-officer: PT403');
select ok(tests.throws_code('x-multi', pg_temp.assign('x-senior', 'ch_jc'), 'PT403'), 'x-multi: PT403');

-- locked role holders and the locked sysadmin
select ok(tests.throws_code('x-locked-pending', pg_temp.assign('x-senior', 'ch_jc'), 'PT403'), 'a pending role holder gets PT403');
select is(pg_temp.hint('x-locked-suspended', pg_temp.assign('x-senior', 'ch_jc')), 'account_inactive', 'a suspended role holder: account_inactive');
select ok(tests.throws_code('x-locked-expelled', pg_temp.assign('x-senior', 'ch_jc'), 'PT403'), 'an expelled role holder gets PT403');
select ok(tests.throws_code('x-locked-suspended', $$ select public.end_role('60000000-0000-4000-8000-000000000101', 'A valid reason') $$, 'PT403'), 'a locked role holder cannot end a role');
select is(tests.rows_as('x-locked-suspended', $$ select id from public.role_assignments_v $$), '[]'::jsonb, 'a locked role holder reads no role_assignments_v row');
select is(tests.rows_as('u-s12', $$ select count(*)::int as n from public.role_assignments_v where member_chapter_id = 'c0a00000-0000-4000-8000-000000000002' $$), '[{"n": 0}]'::jsonb,
  'the ch-1 chairman reads no ch-2 assignment');
select ok((tests.rows_as('u-s12', $$ select count(*)::int as n from public.role_assignments_v where member_chapter_id = 'c0a00000-0000-4000-8000-000000000001' $$) -> 0 ->> 'n')::int > 0, 'the ch-1 chairman reads the ch-1 assignments');

-- ---- state checks ---------------------------------------------------------------------------------------
select is(pg_temp.hint('u-admin', pg_temp.assign('u-admin', 'ch_jc', 'c0a00000-0000-4000-8000-000000000003')), 'self_action', 'self assignment gives self_action');
select is(pg_temp.hint('u-admin', pg_temp.assign('u-s11', 'ch_jc')), 'invalid_transition', 'a pending target gives invalid_transition');
select is(pg_temp.hint('u-admin', pg_temp.assign('x-expelled', 'ch_jc')), 'invalid_transition', 'an expelled target gives invalid_transition');
select is(pg_temp.hint('u-admin', pg_temp.assign('u-s10', 'ch_jc')), 'invalid_transition', 'a suspended target gives invalid_transition');
select is(pg_temp.hint('u-admin', pg_temp.assign('u-par1', 'ch_jc')), 'invalid_transition', 'a parent target is refused');
select is(pg_temp.hint('u-admin', pg_temp.assign('x-parent-unlinked', 'ch_jc')), 'invalid_transition', 'an unlinked parent target is refused');
select ok(tests.throws_code('u-admin', pg_temp.assign('x-senior', 'no_such_role'), 'PT422', 'dbCore.errors.invalidInput'), 'an unknown role gives PT422');
select ok(tests.throws_code('u-admin', pg_temp.assign('x-senior', 'ch_jc', reason => 'abc'), 'PT422', 'validation.tooShort'), 'a short reason gives PT422');
select ok(tests.throws_code('u-admin', format($$ select public.assign_role(tests.uid('x-senior'), 'ch_jc', '{"level":"chapter","chapterIds":[]}', 'A valid reason') $$), 'PT422', 'dbCore.errors.invalidScope'), 'a chapter scope without a chapter gives PT422');
select ok(tests.throws_code('u-admin', pg_temp.assign('x-senior', 'ch_jc', '00000000-0000-4000-8000-0000000000ff'), 'PT422', 'dbCore.errors.invalidScope'), 'an unknown chapter id gives PT422');
select is(pg_temp.hint('u-admin', $$ select public.assign_role(tests.uid('x-senior'), 'ch_jc', '{"level":"national"}', 'A valid reason') $$), 'permission_denied',
  'a role at a scope level it does not allow is refused (scope_not_allowed_for_role)');
select is(pg_temp.call('u-admin', $$ public.check_assign_role('ch_jc', '{"level":"chapter","chapterIds":["c0a00000-0000-4000-8000-000000000001"]}', tests.uid('x-senior')) $$), '{"allowed": true, "reason": null}'::jsonb, 'check_assign_role allows the picker case');
select is(pg_temp.call('u-s12', $$ public.check_assign_role('ch_jc', '{"level":"chapter","chapterIds":["c0a00000-0000-4000-8000-000000000001"]}', tests.uid('x-senior')) $$), '{"allowed": false, "reason": "missing_permission"}'::jsonb,
  'check_assign_role gives a reason for a visible target');
select ok(tests.throws_code('x-ch2-chairman', $$ select public.check_assign_role('ch_jc', '{"level":"chapter","chapterIds":["c0a00000-0000-4000-8000-000000000001"]}', tests.uid('x-senior')) $$, 'PT404'),
  'check_assign_role does not leak the reason for an invisible target');

-- sysadmin can be assigned only by a system assigner; the admin may
select is((pg_temp.call('u-admin', $$ public.assign_role(tests.uid('x-adult-member'), 'sysadmin', '{"level":"system"}', 'Second administrator') $$) ->> 'role'), 'sysadmin', 'a system assigner can assign sysadmin');
select ok(tests.throws_code('u-s12', $$ select public.assign_role(tests.uid('x-senior'), 'sysadmin', '{"level":"system"}', 'A valid reason') $$, 'PT403'), 'a non-system holder cannot assign sysadmin');

-- ---- reassign after end, duplicates, mapping rows --------------------------------------------------------
create temp table first_term on commit drop as
select (pg_temp.call('u-admin', pg_temp.assign('x-senior', 'ch_sec')) ->> 'id')::uuid as id;
select ok(tests.throws_code('u-admin', pg_temp.assign('x-senior', 'ch_sec'), 'PT409', 'admin.errors.roleAlreadyHeld'), 'a duplicate open manual (user, role) gives PT409 roleAlreadyHeld');
select is((pg_temp.call('u-admin', format($$ public.end_role(%L, 'Term is over') $$, (select id from first_term))) ->> 'endedAt') is not null, true, 'end_role sets endedAt');
select is((select count(*)::int from public.audit_log where action = 'role.removed' and subject_user_id = tests.uid('x-senior')), 1, 'one role.removed audit row');
select ok(tests.notified(tests.uid('x-senior'), 'messages.notifications.roleRemoved'), 'the member is notified of the end (roleRemoved)');
select ok(tests.throws_code('u-admin', format($$ select public.end_role(%L, 'Term is over') $$, (select id from first_term)), 'PT404'), 'an ended assignment looks like a missing one (PT404)');
create temp table second_term on commit drop as
select (pg_temp.call('u-admin', pg_temp.assign('x-senior', 'ch_sec')) ->> 'id')::uuid as id;
select isnt((select id from second_term), (select id from first_term), 'reassigning inserts a new row');
select is((select ended_reason from public.role_assignments where id = (select id from first_term)), 'Term is over', 'the old term is kept intact (ended reason)');
select is((select count(*)::int from public.role_assignments where user_id = tests.uid('x-senior') and role = 'ch_sec'), 2, 'both terms exist as history');
select is(pg_temp.hint('u-admin', format($$ select public.end_role(%L, 'A valid reason') $$,
  (select id from public.role_assignments where user_id = tests.uid('u-s01') and source = 'mapping' and ended_at is null))), 'invalid_transition', 'end_role on a mapping row gives invalid_transition');
select ok(tests.throws_code('u-s12', format($$ select public.end_role(%L, 'A valid reason') $$, (select id from second_term)), 'PT403'), 'a chairman cannot end a role (visible, not allowed)');
select ok(tests.throws_code('u-s01', format($$ select public.end_role(%L, 'A valid reason') $$, (select id from second_term)), 'PT404'), 'an invisible assignment gives PT404 on end_role');

-- ---- last administrator ---------------------------------------------------------------------------------------
create temp table admin_row on commit drop as
select id from public.role_assignments where user_id = tests.uid('u-admin') and role = 'sysadmin' and ended_at is null;
-- x-adult-member is a second administrator now: the admin is not the last one
select is(internal.would_orphan_system_admin(tests.uid('u-admin')), false, 'with two administrators neither is the last');
select is(pg_temp.hint('u-admin', format($$ select public.end_role(%L, 'A valid reason') $$, (select id from admin_row))), 'self_action', 'ending your own role is self_action while another administrator exists');
select is((pg_temp.call('x-adult-member', format($$ public.end_role(%L, 'Handing over administration') $$, (select id from admin_row))) ->> 'endedAt') is not null, true, 'the second administrator ends the first one');
select is(internal.would_orphan_system_admin(tests.uid('x-adult-member')), true, 'the remaining administrator is the last one');
select ok(tests.throws_code('x-adult-member', format($$ select public.end_role(%L, 'A valid reason') $$,
  (select id from public.role_assignments where user_id = tests.uid('x-adult-member') and role = 'sysadmin' and ended_at is null)), 'PT409', 'dbCore.errors.lastAdmin'),
  'ending the last administrator role gives PT409 lastAdmin');

-- ---- replay ---------------------------------------------------------------------------------------------------
create temp table replay on commit drop as
select pg_temp.call('x-adult-member', pg_temp.assign('u-s08', 'ch_jc', req => $$'11111111-1111-4111-8111-111111111111'$$)) as r1,
       pg_temp.call('x-adult-member', pg_temp.assign('u-s08', 'ch_jc', req => $$'11111111-1111-4111-8111-111111111111'$$)) as r2;
select is((select r1 from replay), (select r2 from replay), 'a replay returns the same assignment');
select is((select count(*)::int from public.audit_log where request_id = '11111111-1111-4111-8111-111111111111'), 1, 'a replay writes no second audit row');
select ok(tests.throws_code('x-adult-member', format($$ select public.end_role(%L, 'A valid reason', '11111111-1111-4111-8111-111111111111') $$, (select (r1 ->> 'id') from replay)), 'PT409', 'dbCore.errors.requestIdReused'),
  'the same request id for a different action gives PT409');

-- ---- internal.check_assign_role with a synthetic grant ------------------------------------------------------
-- ch_chairman (u-s12, rank 5, ch-1) and nat_coord (u-national-officer, rank 7) hold role.assign for the table.
insert into app.role_grants (role, permission, scope_level) values ('ch_chairman', 'role.assign', 'chapter'), ('nat_coord', 'role.assign', 'national'),
  -- M2i: every chapter role holds event.add, so a role it fully covers needs the same grant at the assigner (synthetic, rolled back).
  ('nat_coord', 'event.add', 'national');
create function pg_temp.chk(actor text, role text, level text, ids text, target text) returns text language sql as $$
  select coalesce(internal.check_assign_role(tests.uid(actor), role, level, case when ids is null then null else string_to_array(ids, ',')::uuid[] end, tests.uid(target)), 'ok')
$$;
select is(pg_temp.chk('u-s12', 'ch_jc', 'chapter', 'c0a00000-0000-4000-8000-000000000001', 'x-senior'), 'ok', 'chairman assigns ch_jc in ch-1');
select is(pg_temp.chk('u-s12', 'ch_jc', 'chapter', 'c0a00000-0000-4000-8000-000000000002', 'x-senior'), 'scope_not_covered', 'chairman cannot assign in ch-2 (scope_not_covered)');
select is(pg_temp.chk('u-s12', 'ch_chairman', 'chapter', 'c0a00000-0000-4000-8000-000000000001', 'x-senior'), 'escalation', 'a role of equal rank is an escalation');
select is(pg_temp.chk('u-s12', 'nat_sec', 'national', null, 'x-senior'), 'scope_not_covered', 'a national role is not covered by a chapter holder');
select is(pg_temp.chk('u-s12', 'ch_jc', 'national', null, 'x-senior'), 'scope_not_allowed_for_role', 'ch_jc is not allowed at national scope');
select is(pg_temp.chk('u-s12', 'ch_jc', 'chapter', null, 'x-senior'), 'scope_not_allowed_for_role', 'a chapter scope needs one chapter');
select is(pg_temp.chk('u-s12', 'ch_jc', 'chapter', 'c0a00000-0000-4000-8000-000000000001,c0a00000-0000-4000-8000-000000000002', 'x-senior'), 'scope_not_allowed_for_role', 'a chapter scope with two chapters is invalid');
select is(pg_temp.chk('u-s12', 'ch_jc', 'chapter', 'c0a00000-0000-4000-8000-000000000001', 'u-s12'), 'self_assignment', 'self assignment');
select is(pg_temp.chk('u-s12', 'ch_jc', 'chapter', 'c0a00000-0000-4000-8000-000000000001', 'x-nat-officer'), 'target_outranks', 'a target holding a higher role (nat_sec) outranks the assigner');
select is(pg_temp.chk('u-s12', 'ch_jc', 'chapter', 'c0a00000-0000-4000-8000-000000000001', 'u-s01'), 'ok', 'a target holding only a lower role (ch_mc) passes');
select is(pg_temp.chk('u-s12', 'sysadmin', 'system', null, 'x-senior'), 'scope_not_covered', 'sysadmin cannot be assigned by a non-system holder');
select is(pg_temp.chk('u-s01', 'ch_jc', 'chapter', 'c0a00000-0000-4000-8000-000000000001', 'x-senior'), 'missing_permission', 'u-s01 lacks role.assign');
select is(pg_temp.chk('u-national-officer', 'ch_chairman', 'chapter', 'c0a00000-0000-4000-8000-000000000001', 'x-senior'), 'escalation', 'a national coordinator cannot hand out a chairman role whose grants exceed its own');
select is(pg_temp.chk('u-national-officer', 'ch_jc', 'chapter', 'c0a00000-0000-4000-8000-000000000001', 'x-senior'), 'ok', 'a national coordinator assigns a chapter role it fully covers');
select is(pg_temp.chk('u-national-officer', 'nat_rep', 'national', null, 'x-senior'), 'escalation', 'a national coordinator cannot assign a higher national role');
select is(pg_temp.chk('x-adult-member', 'sysadmin', 'system', null, 'x-senior'), 'ok', 'a system assigner skips the rank checks');
select is(pg_temp.chk('x-locked-suspended', 'ch_jc', 'chapter', 'c0a00000-0000-4000-8000-000000000001', 'x-senior'), 'missing_permission', 'a locked holder is missing the permission');
-- end_role judges the target against the OTHER roles: the role being ended is left out
select is(pg_temp.chk('u-s12', 'ch_jc', 'chapter', 'c0a00000-0000-4000-8000-000000000001', 'x-nat-officer'), 'target_outranks', 'the target holds nat_sec: it outranks the assigner');
select is(internal.check_assign_role(tests.uid('u-s12'), 'ch_jc', 'chapter', array['c0a00000-0000-4000-8000-000000000001']::uuid[], tests.uid('x-nat-officer'),
  (select id from public.role_assignments where user_id = tests.uid('x-nat-officer') and ended_at is null limit 1)), null, 'without nat_sec the target holds no other role: allowed');

select * from finish();
rollback;
