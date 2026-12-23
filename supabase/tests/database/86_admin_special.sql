-- Admin special assignments: create_special_assignment and revoke_special_assignment. Success cases run
-- as u-admin (system administrator, the only holder of role.assign); denial cases run as the chapter
-- and national roles. The rule "the actor holds role.assign at the scope and holds the permission",
-- the scope-level mismatch and the self paths are tested through internal.can_create_special_assignment
-- called as the owner with a transaction-local synthetic grant (an app.role_grants row giving a role
-- role.assign), rolled back with the test.
begin;
select plan(94);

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
-- create_special_assignment call text
create function pg_temp.mk(target text, perm text default 'resource.upload', level text default 'chapter',
                           starts text default '2026-06-01T00:00:00Z', ends text default '2026-06-20T00:00:00Z',
                           approver text default 'u-s01', req text default 'null', ch text default 'c0a00000-0000-4000-8000-000000000001') returns text language sql as $$
  select format($f$ select public.create_special_assignment(tests.uid(%L), %L, %L::jsonb, %L, %L, 'A valid reason', tests.uid(%L), %s) $f$,
    target, perm, case when level in ('chapter', 'multi_chapter') then format('{"level":"%s","chapterIds":["%s"]}', level, ch) else format('{"level":"%s"}', level) end,
    starts, ends, approver, req)
$$;
create function pg_temp.can(target text, perm text) returns boolean language sql as $$
  select internal.can_for(tests.uid(target), perm, '{"chapterId":"c0a00000-0000-4000-8000-000000000001"}'::jsonb, internal.now())
$$;

-- ---- anon -------------------------------------------------------------------------------------------------
select ok(tests.throws_code('anon', pg_temp.mk('x-senior'), '42501'), 'anon cannot call create_special_assignment');
select ok(tests.throws_code('anon', $$ select public.revoke_special_assignment(gen_random_uuid(), 'A valid reason') $$, '42501'), 'anon cannot call revoke_special_assignment');
select ok(tests.throws_code('anon', $$ select * from public.special_assignments_v $$, '42501'), 'anon cannot read special_assignments_v');
select ok(tests.throws_code('u-admin', $$ insert into public.special_assignments (user_id, permission, scope_level, starts_at, ends_at) values (tests.uid('x-senior'), 'post.create', 'national', now(), now() + interval '1 day') $$, '42501'),
  'a direct insert into special_assignments is refused');

-- ---- create as the administrator, then revoke --------------------------------------------------------------------
select is(pg_temp.can('x-adult-member', 'resource.upload'), false, 'the target cannot upload resources before the grant');
create temp table made on commit drop as select pg_temp.call('u-admin', pg_temp.mk('x-adult-member')) as r;
select is(tests.keys((select r from made)), array['approverId','createdAt','createdBy','endsAt','id','permission','reason','revokedAt','revokedBy','revokeReason','scope','startsAt','userId'],
  'create_special_assignment returns the SpecialAssignment keys');
select is((select r ->> 'approverId' from made), tests.uid('u-s01')::text, 'the DTO reports the approver');
select is(pg_temp.can('x-adult-member', 'resource.upload'), true, 'the grant takes effect');
select is((select count(*)::int from public.audit_log where action = 'special_assignment.created' and entity_type = 'special_assignment' and subject_user_id = tests.uid('x-adult-member')), 1, 'one special_assignment.created audit row');
select is((select metadata ->> 'permission' from public.audit_log where action = 'special_assignment.created' and subject_user_id = tests.uid('x-adult-member')), 'resource.upload', 'the audit metadata names the permission');
select ok(tests.notified(tests.uid('x-adult-member'), 'messages.notifications.specialAssignmentGranted'), 'the target is notified (specialAssignmentGranted)');
select is((select count(*)::int from public.special_assignments where id = ((select r ->> 'id' from made))::uuid and assigned_by = tests.uid('u-admin')), 1, 'the row records the actor');

create temp table revoked on commit drop as select pg_temp.call('u-admin', format($$ public.revoke_special_assignment(%L, 'No longer needed') $$, (select r ->> 'id' from made))) as r;
select is((select r ->> 'revokeReason' from revoked), 'No longer needed', 'revoke returns the revoke reason');
select is(pg_temp.can('x-adult-member', 'resource.upload'), false, 'a revoke takes effect immediately');
select is((select count(*)::int from public.audit_log where action = 'special_assignment.revoked' and subject_user_id = tests.uid('x-adult-member')), 1, 'one special_assignment.revoked audit row');
select ok(tests.notified(tests.uid('x-adult-member'), 'messages.notifications.specialAssignmentRevoked'), 'the target is notified of the revoke');
select is(pg_temp.hint('u-admin', format($$ select public.revoke_special_assignment(%L, 'A valid reason') $$, (select r ->> 'id' from made))), 'invalid_transition', 'a repeated revoke gives invalid_transition');
select ok(tests.throws_code('u-admin', $$ select public.revoke_special_assignment(tests.uid('u-admin'), 'A valid reason') $$, 'PT404'), 'an unknown assignment id gives PT404');

-- ---- denials per persona ------------------------------------------------------------------------------------------
select ok(tests.throws_code('u-s01', pg_temp.mk('x-senior'), 'PT404'), 'u-s01 cannot see the target: PT404');
select is(pg_temp.hint('u-s12', pg_temp.mk('x-senior')), 'permission_denied', 'u-s12 (chairman): permission_denied');
select is(pg_temp.hint('u-officer', pg_temp.mk('x-senior')), 'permission_denied', 'u-officer: permission_denied');
select is(pg_temp.hint('u-national-officer', pg_temp.mk('x-senior')), 'permission_denied', 'u-national-officer: permission_denied');
select ok(tests.throws_code('x-ch2-chairman', pg_temp.mk('x-senior'), 'PT404'), 'x-ch2-chairman against ch-1 data: PT404');
select ok(tests.throws_code('x-locked-pending', pg_temp.mk('x-senior'), 'PT403'), 'a pending role holder gets PT403');
select ok(tests.throws_code('x-locked-suspended', pg_temp.mk('x-senior'), 'PT403'), 'a suspended role holder gets PT403');
select ok(tests.throws_code('x-locked-expelled', pg_temp.mk('x-senior'), 'PT403'), 'an expelled role holder gets PT403');
select ok(tests.throws_code('x-locked-suspended', format($$ select public.revoke_special_assignment(%L, 'A valid reason') $$, (select id from public.special_assignments where reason like 'Fixture special assignment (active)')), 'PT403'), 'a locked holder cannot revoke');
select is(tests.rows_as('x-locked-suspended', $$ select id from public.special_assignments_v $$), '[]'::jsonb, 'a locked holder reads no special_assignments_v row');
select ok(tests.throws_code('x-ch2-chairman', format($$ select public.revoke_special_assignment(%L, 'A valid reason') $$, (select id from public.special_assignments where reason like 'Fixture special assignment (active)')), 'PT404'),
  'x-ch2-chairman cannot revoke a ch-1 grant (invisible)');
select is(pg_temp.hint('u-s12', format($$ select public.revoke_special_assignment(%L, 'A valid reason') $$, (select id from public.special_assignments where reason like 'Fixture special assignment (active)'))), 'permission_denied',
  'a chairman sees the ch-1 grant but may not revoke it');
select is(tests.rows_as('x-ch2-chairman', $$ select count(*)::int as n from public.special_assignments_v where member_chapter_id = 'c0a00000-0000-4000-8000-000000000001' $$), '[{"n": 0}]'::jsonb, 'the ch-2 chairman reads no ch-1 special assignment');
select is(tests.rows_as('x-adult-member', $$ select count(*)::int as n from public.special_assignments_v $$), '[{"n": 2}]'::jsonb, 'a member reads only own special assignments (the fixture and the one made above)');

-- ---- permissions outside the allowlist ---------------------------------------------------------------------------------
select ok(tests.throws_code('u-admin', pg_temp.mk('x-senior', p), 'PT403'), p || ' is not assignable (PT403)')
  from unnest(array['member.profile.read', 'role.assign', 'account.verify', 'member.access.manage', 'system.manage', 'audit.read.chapter',
                    'audit.read.national', 'integration.read', 'integration.manage', 'notification.send.national', 'email.send.mass',
                    'translation.publish', 'post.approve', 'event.approve', 'chapter.update', 'resource.archive']) p;
select is(pg_temp.hint('u-admin', pg_temp.mk('x-senior', 'role.assign')), 'permission_denied', 'the refusal reason is permission_denied');
select ok(tests.throws_code('u-admin', pg_temp.mk('x-senior', 'no.such_permission'), 'PT422', 'dbCore.errors.unknownPermission'), 'an unknown permission gives PT422');
select is((select count(*)::int from app.special_assignable_permissions), 10, 'the allowlist holds ten permissions');

-- ---- validation -----------------------------------------------------------------------------------------------------------
select ok(tests.throws_code('u-admin', pg_temp.mk('x-senior', ends => '2026-12-01T00:00:00Z'), 'PT422', 'dbCore.errors.invalidDuration'), 'a duration over 180 days gives PT422');
select ok(tests.throws_code('u-admin', pg_temp.mk('x-senior', starts => '2026-05-01T00:00:00Z', ends => '2026-05-20T00:00:00Z'), 'PT422', 'dbCore.errors.invalidDuration'), 'a past ends_at gives PT422');
select ok(tests.throws_code('u-admin', pg_temp.mk('x-senior', starts => '2026-06-10T00:00:00Z', ends => '2026-06-05T00:00:00Z'), 'PT422', 'dbCore.errors.invalidDuration'), 'ends before starts gives PT422');
select is(pg_temp.hint('u-admin', pg_temp.mk('u-admin')), 'self_action', 'a self-target gives self_action');
select ok(tests.throws_code('u-admin', pg_temp.mk('x-senior', approver => 'x-senior'), 'PT422', 'admin.errors.invalidApprover'), 'the approver cannot be the target');
select ok(tests.throws_code('u-admin', pg_temp.mk('x-senior', approver => 'u-admin'), 'PT422', 'admin.errors.invalidApprover'), 'the approver cannot be the actor');
select ok(tests.throws_code('u-admin', pg_temp.mk('x-senior', approver => 'u-s11'), 'PT422', 'admin.errors.invalidApprover'), 'a pending approver is refused');
select ok(tests.throws_code('u-admin', pg_temp.mk('x-senior', approver => 'u-s10'), 'PT422', 'admin.errors.invalidApprover'), 'a suspended approver is refused');
select ok(tests.throws_code('u-admin', pg_temp.mk('x-senior', level => 'self'), 'PT422', 'dbCore.errors.invalidScope'), 'a scope the permission does not allow gives PT422');
select ok(tests.throws_code('u-admin', pg_temp.mk('x-senior', level => 'multi_chapter'), 'PT422', 'dbCore.errors.invalidScope'), 'multi_chapter needs at least two chapters');
select ok(tests.throws_code('u-admin', pg_temp.mk('u-s11'), 'PT404'), 'a pending target is not found');
select ok(tests.throws_code('u-admin', pg_temp.mk('x-expelled'), 'PT404'), 'an expelled target is not found');
select ok(tests.throws_code('u-admin', pg_temp.mk('u-s10'), 'PT404'), 'a suspended target is not found');
select is(pg_temp.hint('u-admin', pg_temp.mk('u-par1')), 'invalid_transition', 'a parent target is refused');
select ok(tests.throws_code('u-admin', pg_temp.mk('x-senior', ch => '00000000-0000-4000-8000-0000000000ff'), 'PT422', 'dbCore.errors.invalidScope'), 'an unknown chapter id gives PT422');
select ok(tests.throws_code('u-admin', format($$ select public.create_special_assignment(tests.uid('x-senior'), 'post.create', '{"level":"chapter","chapterIds":["c0a00000-0000-4000-8000-000000000001"]}', '2026-06-01T00:00:00Z', '2026-06-20T00:00:00Z', 'abc', tests.uid('u-s01')) $$), 'PT422', 'validation.tooShort'),
  'a short reason gives PT422');

-- boundaries with the test clock
select is((pg_temp.call('u-admin', pg_temp.mk('x-senior', perm => 'post.create', starts => '2026-06-01T00:00:00Z', ends => '2026-11-28T00:00:00Z') ) ->> 'endsAt'), '2026-11-28T00:00:00.000Z', 'exactly 180 days is allowed');
select ok(tests.throws_code('u-admin', pg_temp.mk('x-senior', perm => 'post.update', starts => '2026-06-01T00:00:00Z', ends => '2026-11-28T00:00:01Z'), 'PT422'), '180 days and one second is refused');
select ok(tests.throws_code('u-admin', pg_temp.mk('x-senior', perm => 'post.update', starts => '2026-05-01T00:00:00Z', ends => '2026-06-01T00:00:00Z'), 'PT422'), 'ends_at equal to now is refused');
select is((pg_temp.call('u-admin', pg_temp.mk('x-senior', perm => 'event.update', starts => '2026-05-01T00:00:00Z', ends => '2026-06-01T00:00:01Z') ) ->> 'permission'), 'event.update', 'ends_at one second after now is allowed (already started)');
select is(pg_temp.can('x-senior', 'event.update'), true, 'a grant that started in the past is active at once');
select is((select tests.set_now('2026-06-01T00:00:02Z') is not null), true, 'the clock moves past ends_at');
select is(pg_temp.can('x-senior', 'event.update'), false, 'the grant has expired one second later');
select is((select tests.set_now('2026-06-01T00:00:00Z') is not null), true, 'the clock is reset');

-- ---- replay ---------------------------------------------------------------------------------------------------------------------
create temp table replay on commit drop as
select pg_temp.call('u-admin', pg_temp.mk('x-minor-unlinked', perm => 'event.create', req => $$'22222222-2222-4222-8222-222222222222'$$)) as r1,
       pg_temp.call('u-admin', pg_temp.mk('x-minor-unlinked', perm => 'event.create', req => $$'22222222-2222-4222-8222-222222222222'$$)) as r2;
select is((select r1 from replay), (select r2 from replay), 'a replay returns the same assignment');
select is((select count(*)::int from public.audit_log where request_id = '22222222-2222-4222-8222-222222222222'), 1, 'a replay writes no second audit row');
select ok(tests.throws_code('u-admin', format($$ select public.revoke_special_assignment(%L, 'A valid reason', '22222222-2222-4222-8222-222222222222') $$, (select r1 ->> 'id' from replay)), 'PT409', 'dbCore.errors.requestIdReused'),
  'the same request id for another action gives PT409');

-- ---- internal.can_create_special_assignment with a synthetic grant ----------------------------------------------------------------
insert into app.role_grants (role, permission, scope_level) values ('ch_chairman', 'role.assign', 'chapter'), ('ch_mc', 'role.assign', 'chapter');
create function pg_temp.cc(actor text, perm text, level text, ids text, target text) returns text language sql as $$
  select coalesce(internal.can_create_special_assignment(tests.uid(actor), perm, level, case when ids is null then null else string_to_array(ids, ',')::uuid[] end, tests.uid(target)), 'ok')
$$;
select is(pg_temp.cc('u-s12', 'event.create', 'chapter', 'c0a00000-0000-4000-8000-000000000001', 'x-senior'), 'ok', 'the chairman holds role.assign and the permission in ch-1');
select is(pg_temp.cc('u-s12', 'event.create', 'chapter', 'c0a00000-0000-4000-8000-000000000002', 'x-senior'), 'role_assign_not_held', 'role.assign is not held in ch-2');
select is(pg_temp.cc('u-s12', 'event.create', 'national', null, 'x-senior'), 'role_assign_not_held', 'a chairman does not hold role.assign nationally (event.create allows the national level)');
select is(pg_temp.cc('u-s12', 'event.create', 'self', null, 'x-senior'), 'scope_level_not_allowed', 'event.create has no self scope level');
select is(pg_temp.cc('u-s12', 'role.assign', 'chapter', 'c0a00000-0000-4000-8000-000000000001', 'x-senior'), 'permission_not_assignable', 'role.assign is not on the allowlist');
select is(pg_temp.cc('u-s12', 'event.create', 'chapter', 'c0a00000-0000-4000-8000-000000000001', 'u-s12'), 'self_action', 'the actor cannot grant to themselves');
select is(pg_temp.cc('u-s01', 'resource.upload', 'chapter', 'c0a00000-0000-4000-8000-000000000001', 'x-senior'), 'permission_not_held', 'the master councillor does not hold resource.upload');
select is(pg_temp.cc('u-s01', 'event.create', 'chapter', 'c0a00000-0000-4000-8000-000000000001', 'x-senior'), 'ok', 'the master councillor holds event.create');
select is(pg_temp.cc('u-officer', 'attendance.read', 'chapter', 'c0a00000-0000-4000-8000-000000000001', 'x-senior'), 'role_assign_not_held', 'a secretary without role.assign');
select is(pg_temp.cc('u-admin', 'translation.create', 'national', null, 'x-senior'), 'ok', 'the administrator grants at national scope');
select is(pg_temp.cc('x-locked-suspended', 'event.create', 'chapter', 'c0a00000-0000-4000-8000-000000000001', 'x-senior'), 'role_assign_not_held', 'a locked holder holds nothing');
select is(internal.can_revoke_special_assignment(tests.uid('u-s12'), 'chapter', array['c0a00000-0000-4000-8000-000000000001']::uuid[]), true, 'the chairman with a synthetic role.assign may revoke in ch-1');
select is(internal.can_revoke_special_assignment(tests.uid('u-s12'), 'chapter', array['c0a00000-0000-4000-8000-000000000002']::uuid[]), false, 'but not in ch-2');
select is(internal.can_revoke_special_assignment(tests.uid('u-s12'), 'self', null), true, 'a self-scope revoke needs role.assign anywhere');
select is(internal.can_revoke_special_assignment(tests.uid('u-s01'), 'self', null), true, 'a synthetic role.assign holder may revoke a self-scope grant');
select is(internal.can_revoke_special_assignment(tests.uid('u-officer'), 'self', null), false, 'a member without role.assign may not');

select * from finish();
rollback;
