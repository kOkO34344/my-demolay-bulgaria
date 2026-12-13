-- Member status: every transition allowed and denied, the lock effects (roles, special assignments,
-- sessions, ban, hooks) with their audit rows, zero grants for locked accounts, the access-token hook,
-- the rank and self guards, and erase_pending_member.
begin;
select plan(79);

select tests.set_now('2026-06-01T00:00:00Z');

-- synthetic holders of roles the persona catalogue does not carry (rolled back with the test)
create function pg_temp.mk(p text, p_role text) returns uuid language plpgsql as $$
begin
  insert into auth.users (id, email) values (tests.uid(p), p || '@example.org');
  insert into public.members (user_id, username, first_name_en, first_name_bg, last_name_en, last_name_bg, display_name_en, display_name_bg,
                              member_type, status, chapter_id, is_fictional)
  values (tests.uid(p), p, 'Test', 'Тест', p, p, 'Test ' || p, 'Тест ' || p, 'advisor', 'active', 'c0a00000-0000-4000-8000-000000000002', true);
  insert into public.role_assignments (user_id, role, scope_level, source) values (tests.uid(p), p_role, 'national', 'manual');
  return tests.uid(p);
end $$;
alter table public.members disable trigger require_audit;
alter table public.role_assignments disable trigger require_audit;
select pg_temp.mk('x-test-exec', 'exec_director');
select pg_temp.mk('x-test-natrep', 'nat_rep');
select pg_temp.mk('x-test-sys2', 'sysadmin');
insert into public.role_assignments (user_id, role, scope_level, chapter_ids, source)
values (tests.uid('x-adult-member'), 'ch_jc', 'chapter', array['c0a00000-0000-4000-8000-000000000001']::uuid[], 'manual');
select is(internal.would_orphan_system_admin(tests.uid('x-test-sys2')), false, 'with two holders neither is the last one');
select is(internal.would_orphan_system_admin(tests.uid('u-s12')), false, 'a non-administrator is never the last administrator');
update public.members set status = 'suspended' where user_id = tests.uid('x-test-sys2');
select is(internal.would_orphan_system_admin(tests.uid('u-admin')), true, 'the only active holder is the last system administrator');
alter table public.members enable trigger require_audit;
alter table public.role_assignments enable trigger require_audit;

create function pg_temp.set_status(p text, target text, to_status text, reason text default 'A valid reason') returns jsonb language sql as $$
  select tests.rows_as(p, format('select public.set_member_status(tests.uid(%L), %L, %L) as r', target, to_status, reason)) -> 0 -> 'r'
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
create function pg_temp.hint(q text, p text) returns text language plpgsql as $$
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
create function pg_temp.banned(p text) returns boolean language sql as $$
  select banned_until is not null from auth.users where id = tests.uid(p)
$$;

-- active <-> suspended, active -> expelled (member.access.manage in the chapter)
select is(pg_temp.set_status('u-officer', 'u-member', 'suspended') #>> '{account,status}', 'suspended', 'a secretary suspends an active member');
select is((select count(*)::int from public.audit_log where action = 'member.status_changed' and subject_user_id = tests.uid('u-member')), 1, 'the change writes one member.status_changed row');
select is((select to_status from public.member_status_events where user_id = tests.uid('u-member') order by at desc, id desc limit 1), 'suspended', 'the change is recorded in member_status_events');
select ok(tests.notified(tests.uid('u-member'), 'dbCore.notifications.accountSuspended'), 'the member is notified of the lock');
select is(pg_temp.banned('u-member'), true, 'a locked auth user is banned');
select is((select count(*)::int from internal.effective_grants_for(tests.uid('u-member'), internal.now())), 0, 'a suspended member holds no grants');
select is(internal.can_for(tests.uid('u-member'), 'event.read', '{}', internal.now()), false, 'can() is false for a suspended member');
select is(pg_temp.set_status('u-officer', 'u-member', 'active') #>> '{account,status}', 'active', 'a secretary reinstates a suspended member');
select is(pg_temp.banned('u-member'), false, 'reinstating clears banned_until');
select is(internal.can_for(tests.uid('u-member'), 'event.read', '{}', internal.now()), true, 'a reinstated member can read events again');
select is(pg_temp.set_status('u-officer', 'u-member', 'expelled') #>> '{account,status}', 'expelled', 'a secretary expels an active member');
select ok(tests.throws_code('u-officer', $$ select public.set_member_status(tests.uid('u-member'), 'active', 'A valid reason') $$, 'PT403', 'dbCore.errors.forbidden'), 'expelled to active needs system.manage (a secretary is refused)');
select is(pg_temp.set_status('u-admin', 'u-member', 'active') #>> '{account,status}', 'active', 'a system administrator reinstates an expelled member');
select is(pg_temp.banned('u-member'), false, 'reinstating from expelled clears banned_until');

-- transitions out of pending are never possible here
select ok(tests.throws_code('u-officer', $$ select public.set_member_status(tests.uid('u-s11'), 'active', 'A valid reason') $$, 'PT403', 'dbCore.errors.forbidden'), 'pending to active is refused');
select ok(tests.throws_code('u-officer', $$ select public.set_member_status(tests.uid('u-s11'), 'suspended', 'A valid reason') $$, 'PT403', 'dbCore.errors.forbidden'), 'pending to suspended is refused');
select ok(tests.throws_code('u-officer', $$ select public.set_member_status(tests.uid('u-s11'), 'expelled', 'A valid reason') $$, 'PT403', 'dbCore.errors.forbidden'), 'pending to expelled is refused');
select ok(tests.throws_code('u-admin', $$ select public.set_member_status(tests.uid('u-s11'), 'active', 'A valid reason') $$, 'PT403', 'dbCore.errors.forbidden'), 'even a system administrator cannot activate a pending member here');
select is((select hint from (select pg_temp.hint($$ select public.set_member_status(tests.uid('u-s11'), 'active', 'A valid reason') $$, 'u-officer') as hint) x), 'invalid_transition', 'the refusal reason is invalid_transition');
select ok(tests.throws_code('u-officer', $$ select public.set_member_status(tests.uid('u-member'), 'pending', 'A valid reason') $$, 'PT403', 'dbCore.errors.forbidden'), 'nobody is moved back to pending');
select ok(tests.throws_code('u-officer', $$ select public.set_member_status(tests.uid('u-member'), 'active', 'A valid reason') $$, 'PT403', 'dbCore.errors.forbidden'), 'a no-op transition is refused');

-- validation, masking, self and permission guards
select ok(tests.throws_code('u-officer', $$ select public.set_member_status(tests.uid('u-member'), 'suspended', 'abc') $$, 'PT422', 'validation.tooShort'), 'a reason shorter than MIN_REASON_LENGTH is rejected');
select ok(tests.throws_code('u-officer', $$ select public.set_member_status(tests.uid('u-member'), 'gone', 'A valid reason') $$, 'PT422', 'dbCore.errors.invalidInput'), 'an unknown status is rejected');
select ok(tests.throws_code('u-officer', $$ select public.set_member_status(tests.uid('u-officer'), 'suspended', 'A valid reason') $$, 'PT403', 'dbCore.errors.forbidden'), 'self-action is refused');
select ok(tests.throws_code('x-ch2-chairman', $$ select public.set_member_status(tests.uid('u-member'), 'suspended', 'A valid reason') $$, 'PT404', 'dbCore.errors.notFound'), 'another chapter''s chairman gets PT404 (existence masking)');
select ok(tests.throws_code('u-member', $$ select public.set_member_status(tests.uid('u-s08'), 'suspended', 'A valid reason') $$, 'PT404', 'dbCore.errors.notFound'), 'an ordinary member gets PT404');
select ok(tests.throws_code('u-treasurer', $$ select public.set_member_status(tests.uid('u-s08'), 'suspended', 'A valid reason') $$, 'PT403', 'dbCore.errors.forbidden'), 'a roster-only officer sees the target but may not act (PT403)');
select ok(tests.throws_code('u-treasurer', $$ select public.set_member_status(tests.uid('u-s09'), 'suspended', 'A valid reason') $$, 'PT404', 'dbCore.errors.notFound'), 'a roster-only officer cannot see a hidden member, so PT404');
select ok(tests.throws_code('anon', $$ select public.set_member_status(tests.uid('u-s08'), 'suspended', 'A valid reason') $$, '42501'), 'anon cannot call set_member_status');
select ok(tests.throws_code('x-locked-suspended', $$ select public.set_member_status(tests.uid('u-s08'), 'suspended', 'A valid reason') $$, 'PT403', 'dbCore.errors.forbidden'), 'a suspended caller is refused');
select ok(tests.throws_code('x-locked-pending', $$ select public.set_member_status(tests.uid('u-s08'), 'suspended', 'A valid reason') $$, 'PT403', 'dbCore.errors.forbidden'), 'a pending caller is refused');

-- rank guards
select ok(tests.throws_code('x-nat-officer', $$ select public.set_member_status(tests.uid('u-admin'), 'suspended', 'A valid reason') $$, 'PT403', 'dbCore.errors.forbidden'), 'a national secretary cannot suspend a system administrator');
select ok(tests.throws_code('x-nat-officer', $$ select public.set_member_status(tests.uid('u-admin'), 'expelled', 'A valid reason') $$, 'PT403', 'dbCore.errors.forbidden'), 'a national secretary cannot expel a system administrator');
select ok(tests.throws_code('x-test-exec', $$ select public.set_member_status(tests.uid('u-admin'), 'suspended', 'A valid reason') $$, 'PT403', 'dbCore.errors.forbidden'), 'an executive director cannot suspend a system administrator');
select ok(tests.throws_code('x-test-exec', $$ select public.set_member_status(tests.uid('u-admin'), 'expelled', 'A valid reason') $$, 'PT403', 'dbCore.errors.forbidden'), 'an executive director cannot expel a system administrator');
select ok(tests.throws_code('x-test-exec', $$ select public.set_member_status(tests.uid('x-test-natrep'), 'suspended', 'A valid reason') $$, 'PT403', 'dbCore.errors.forbidden'), 'an executive director cannot lock a role of equal rank');
select is(pg_temp.set_status('u-admin', 'u-treasurer', 'suspended') #>> '{account,status}', 'suspended', 'a system administrator locks a lower-ranked member');
select ok(tests.throws_code('u-admin', $$ select public.set_member_status(tests.uid('u-admin'), 'suspended', 'A valid reason') $$, 'PT403', 'dbCore.errors.forbidden'), 'a system administrator cannot suspend themselves');

-- the last system administrator
select ok(tests.throws_code('u-admin', $$ select public.set_member_status(tests.uid('u-admin'), 'expelled', 'A valid reason') $$, 'PT403'), 'the last system administrator cannot expel themselves either');

-- lock effects: roles ended, special assignments revoked, three audit actions, clean commit
select is(internal.can_for(tests.uid('x-adult-member'), 'event.create', '{"chapterId":"c0a00000-0000-4000-8000-000000000001"}', internal.now()), true, 'the member holds permissions before the lock');
select is(pg_temp.set_status('u-advisor', 'x-adult-member', 'suspended') #>> '{account,status}', 'suspended', 'a chairman suspends a member holding a role and a special assignment');
select is((select count(*)::int from public.role_assignments where user_id = tests.uid('x-adult-member') and ended_at is null), 0, 'the open roles were ended');
select is((select count(*)::int from public.special_assignments where user_id = tests.uid('x-adult-member') and revoked_at is null), 0, 'the special assignments were revoked');
select is(
  (select array_agg(action order by action) from public.audit_log where subject_user_id = tests.uid('x-adult-member')),
  array['member.status_changed', 'role.removed', 'special_assignment.revoked'], 'the three audit actions are written together');
select is(pg_temp.commit_check('select 1'), 'ok', 'the transaction commits cleanly (no audit_missing)');
select is(internal.can_for(tests.uid('x-adult-member'), 'event.create', '{"chapterId":"c0a00000-0000-4000-8000-000000000001"}', internal.now()), false, 'can() is false everywhere after the lock');
select is(pg_temp.set_status('u-advisor', 'x-adult-member', 'active') #>> '{account,status}', 'active', 'reinstating works');
select is((select count(*)::int from public.role_assignments where user_id = tests.uid('x-adult-member') and ended_at is null), 0, 'reinstating does not restore roles');

-- zero grants for every locked or missing account, including a locked system administrator
select is((select count(*)::int from public.members m cross join lateral internal.effective_grants_for(m.user_id, internal.now()) g where m.status <> 'active'), 0, 'no locked or pending member holds a grant');
select is((select count(*)::int from internal.effective_grants_for(gen_random_uuid(), internal.now())), 0, 'a user without a members row holds no grants');
select is((select count(*)::int from internal.effective_grants_for(tests.uid('x-locked-expelled'), internal.now())), 0, 'a locked user holding a role holds no grants');
select is((select count(*)::int from internal.effective_grants_for(tests.uid('x-test-sys2'), internal.now())), 0, 'a suspended system administrator with an open role holds no grants');

-- the access-token hook
select is(public.custom_access_token_hook(jsonb_build_object('user_id', tests.uid('u-s11'), 'claims', '{}'::jsonb)) -> 'error' ->> 'message', 'account_pending', 'the hook refuses a pending account');
select is(public.custom_access_token_hook(jsonb_build_object('user_id', tests.uid('u-s10'), 'claims', '{}'::jsonb)) -> 'error' ->> 'message', 'account_suspended', 'the hook refuses a suspended account');
select is(public.custom_access_token_hook(jsonb_build_object('user_id', tests.uid('x-expelled'), 'claims', '{}'::jsonb)) -> 'error' ->> 'message', 'account_expelled', 'the hook refuses an expelled account');
select is(public.custom_access_token_hook(jsonb_build_object('user_id', gen_random_uuid(), 'claims', '{}'::jsonb)) -> 'error' ->> 'message', 'account_missing', 'the hook refuses a user without a member row');
select is(public.custom_access_token_hook(jsonb_build_object('user_id', tests.uid('u-s10'), 'claims', '{}'::jsonb)) -> 'error' -> 'http_code', '403'::jsonb, 'the refusal carries http_code 403');
select is(public.custom_access_token_hook(jsonb_build_object('user_id', tests.uid('u-member'), 'claims', '{"sub":"x"}'::jsonb)) -> 'claims', '{"sub":"x","app_status":"active","app_member_type":"active"}'::jsonb, 'an active account gets only the UI claims');
select is(has_function_privilege('authenticated', 'public.custom_access_token_hook(jsonb)', 'execute'), false, 'authenticated cannot call the hook');
select is(has_function_privilege('supabase_auth_admin', 'public.custom_access_token_hook(jsonb)', 'execute'), true, 'supabase_auth_admin can call the hook');

-- sessions: the guard path
insert into auth.sessions (id, user_id) values ('00000000-0000-4000-8000-0000000000d1', tests.uid('u-s08'));
insert into auth.refresh_tokens (token, user_id, session_id) values ('probe-token', tests.uid('u-s08')::text, '00000000-0000-4000-8000-0000000000d1');
select lives_ok($$ select internal.revoke_sessions(tests.uid('u-s08')) $$, 'revoke_sessions runs behind its guards');
select is((select count(*)::int from auth.sessions where user_id = tests.uid('u-s08')) + (select count(*)::int from auth.refresh_tokens where user_id = tests.uid('u-s08')::text), 0, 'revoke_sessions ends every session and refresh token');

-- member-lock hook registry
create temp table hook_log (uid uuid);
create function tests.hook_probe(p_uid uuid) returns void language plpgsql as $$ begin insert into hook_log values (p_uid); end $$;
insert into internal.member_lock_hooks (fn) values ('tests.hook_probe'::regproc);
select is(pg_temp.set_status('u-officer', 'u-s08', 'suspended') #>> '{account,status}', 'suspended', 'suspending runs the registered hooks');
select is((select count(*)::int from hook_log where uid = tests.uid('u-s08')), 1, 'the hook ran once for the locked member');
select is(pg_temp.set_status('u-officer', 'u-s08', 'active') #>> '{account,status}', 'active', 'reinstating does not run the lock hooks');
select is((select count(*)::int from hook_log), 1, 'the hook did not run on reinstatement');

-- erase_pending_member
select throws_ok($$ select internal.erase_pending_member(tests.uid('u-member')) $$, 'PT403', 'dbCore.errors.forbidden', 'erase_pending_member refuses an active member');
select throws_ok($$ select internal.erase_pending_member(gen_random_uuid()) $$, 'PT404', 'dbCore.errors.notFound', 'erase_pending_member refuses an unknown member');
select lives_ok($$ select internal.erase_pending_member(tests.uid('u-s11')) $$, 'erase_pending_member works for a pending member');
select is((select count(*)::int from public.members where user_id = tests.uid('u-s11')) + (select count(*)::int from public.member_consents where user_id = tests.uid('u-s11'))
        + (select count(*)::int from public.member_private where user_id = tests.uid('u-s11')) + (select count(*)::int from auth.users where id = tests.uid('u-s11')), 0, 'no member row, consent, private row or auth user is left');
select is(internal.audit_verify(), null, 'the audit chain is still valid');
select throws_ok($$ delete from public.members where user_id = tests.uid('u-member') $$, null, null, 'an active member cannot be hard-deleted');

-- replay: a retry with the same (actor, request id) after the change was applied returns the member and writes nothing
select is(tests.rows_as('u-admin', $q$ select public.set_member_status(tests.uid('x-test-natrep'), 'suspended', 'A valid reason', '5e1a0000-0000-4000-8000-000000000001') as r $q$) -> 0 -> 'r' #>> '{account,status}', 'suspended', 'replay setup: the first call suspends');
select is(tests.rows_as('u-admin', $q$ select public.set_member_status(tests.uid('x-test-natrep'), 'suspended', 'A valid reason', '5e1a0000-0000-4000-8000-000000000001') as r $q$) -> 0 -> 'r' #>> '{account,status}', 'suspended', 'a replay returns the member instead of invalid_transition');
select is((select count(*)::int from public.member_status_events where request_id = '5e1a0000-0000-4000-8000-000000000001'), 1, 'a replay writes no second status event');
select is((select count(*)::int from public.audit_log where request_id = '5e1a0000-0000-4000-8000-000000000001' and action = 'member.status_changed'), 1, 'a replay writes no second audit row');

select * from finish();
rollback;
