-- Audit: append-only hash chain, the commit-time audit_missing guard, replay and request-id rules, and
-- the confirmed-only contact sync.
begin;
select plan(46);

-- registry of the guarded foundation tables
select is((select count(*)::int from internal.require_audit_registry where table_name = any (array['public.role_assignments'::regclass, 'public.special_assignments'::regclass, 'public.position_role_mappings'::regclass, 'public.members'::regclass, 'public.member_private'::regclass, 'public.member_consents'::regclass, 'public.parent_child_links'::regclass, 'public.chapters'::regclass, 'public.chapter_details'::regclass])), 9, 'the foundation registers exactly nine guarded tables (domain items add their own)');
select ok(not ('member.private_viewed' = any (select unnest(allowed_actions) from internal.require_audit_registry where table_name = 'public.members'::regclass)),
  'the members registration excludes member.private_viewed');
select is((select count(*)::int from internal.require_audit_registry where exists (select 1 from unnest(allowed_actions) a where a like '%*%' or a like '%.%.*')), 0, 'no registration uses a wildcard');
select is((select count(*)::int from pg_trigger t where t.tgname = 'require_audit' and t.tgdeferrable and t.tginitdeferred and t.tgrelid = any (array['public.role_assignments'::regclass, 'public.special_assignments'::regclass, 'public.position_role_mappings'::regclass, 'public.members'::regclass, 'public.member_private'::regclass, 'public.member_consents'::regclass, 'public.parent_child_links'::regclass, 'public.chapters'::regclass, 'public.chapter_details'::regclass])), 9, 'every guard is a deferrable initially deferred constraint trigger');

-- append-only
create temp table appended as
select internal.audit_append('chapter.updated', 'chapter', 'c0a00000-0000-4000-8000-000000000001', 'c0a00000-0000-4000-8000-000000000001', null,
  'messages.audit.chapterUpdated', '{}', '{}', null, true) as seq;
select is((select seq from appended), (select max(seq) from public.audit_log), 'audit_append returns the new sequence number');
select throws_ok($$ update public.audit_log set entity_type = 'x' $$, 'PT403', 'dbCore.errors.forbidden', 'UPDATE on audit_log raises');
select throws_ok($$ delete from public.audit_log $$, 'PT403', 'dbCore.errors.forbidden', 'DELETE on audit_log raises');
select throws_ok($$ truncate public.audit_log $$, 'PT403', 'dbCore.errors.forbidden', 'TRUNCATE on audit_log raises');
select throws_ok($$ select internal.audit_append('no.such_action', 'chapter', 'x', null, null, 'k') $$, 'PT422', 'dbCore.errors.unknownAuditAction', 'an unknown action code fails (typos are caught)');
select is(has_table_privilege('authenticated', 'public.audit_log', 'select'), false, 'authenticated cannot read audit_log');
select is(has_table_privilege('service_role', 'public.audit_log', 'insert'), false, 'service_role cannot insert into audit_log');

-- the hash chain
select is(internal.audit_verify(), null, 'the chain verifies');
select is((select prev_hash from public.audit_log order by seq limit 1), '\x0000000000000000000000000000000000000000000000000000000000000000'::bytea, 'the genesis prev_hash is 32 zero bytes');
select is((select count(*)::int from public.audit_log), (select max(seq)::int from public.audit_log), 'seq is contiguous');
select is((select (internal.audit_head() ->> 'seq')::bigint), (select max(seq) from public.audit_log), 'audit_head returns the latest seq');
select is((select internal.audit_head() ->> 'row_hash'), (select encode(row_hash, 'hex') from public.audit_log order by seq desc limit 1), 'audit_head returns the latest row hash');
select is((select actor_role || '/' || actor_scope from public.audit_log order by seq desc limit 1), 'system/system', 'a system row has role and scope system');
alter table public.audit_log disable trigger user;
update public.audit_log set summary = '{"kind":"key","key":"tampered","params":{}}' where seq = (select max(seq) from public.audit_log);
alter table public.audit_log enable trigger user;
select is(internal.audit_verify(), (select max(seq) from public.audit_log), 'tampering by a superuser with triggers disabled is caught by audit_verify');

-- audit_missing: a direct write to a guarded table fails at commit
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

select is(pg_temp.commit_check($$ insert into public.role_assignments (user_id, role, scope_level, chapter_ids, source)
  values (tests.uid('u-member'), 'ch_sec', 'chapter', array['c0a00000-0000-4000-8000-000000000001']::uuid[], 'manual') $$), 'audit_missing', 'a direct insert into role_assignments fails with audit_missing');
select is(pg_temp.commit_check($$ update public.members set bio = 'x' where user_id = tests.uid('u-member') $$), 'audit_missing', 'a direct update of members fails with audit_missing');
select is(pg_temp.commit_check($$ update public.chapters set city_en = 'Tarnovo 2' where slug = 'tsarevgrad-tarnov' $$), 'audit_missing', 'a direct update of chapters fails with audit_missing');
select is(pg_temp.commit_check($$ insert into public.special_assignments (user_id, permission, scope_level, chapter_ids, starts_at, ends_at)
  values (tests.uid('u-member'), 'event.create', 'chapter', array['c0a00000-0000-4000-8000-000000000001']::uuid[], internal.now(), internal.now() + interval '1 day') $$), 'audit_missing', 'a direct insert into special_assignments fails with audit_missing');
select is(pg_temp.commit_check($$
  select internal.audit_append('chapter.updated', 'chapter', 'unrelated', null, null, 'messages.audit.chapterUpdated', '{}', '{}', null, true);
  insert into public.role_assignments (user_id, role, scope_level, chapter_ids, source)
  values (tests.uid('u-member'), 'ch_sec', 'chapter', array['c0a00000-0000-4000-8000-000000000001']::uuid[], 'manual') $$), 'audit_missing',
  'an unrelated earlier audit row in the same transaction does not satisfy the guard');
select is(pg_temp.commit_check($$
  select internal.audit_append('role.assigned', 'role_assignment', tests.uid('u-s08')::text, null, tests.uid('u-s08'), 'messages.audit.roleAssigned', '{}', '{}', null, true);
  insert into public.role_assignments (user_id, role, scope_level, chapter_ids, source)
  values (tests.uid('u-member'), 'ch_sec', 'chapter', array['c0a00000-0000-4000-8000-000000000001']::uuid[], 'manual') $$), 'audit_missing',
  'an audit row for another subject does not satisfy the guard');
select is(pg_temp.commit_check($$
  select internal.audit_append('member.private_viewed', 'member', tests.uid('u-member')::text, null, tests.uid('u-member'), 'dbCore.audit.privateViewed', '{}', '{}', null, true);
  update public.members set bio = 'x' where user_id = tests.uid('u-member') $$), 'audit_missing',
  'a member.private_viewed row does not satisfy a members update');
select is(pg_temp.commit_check($$
  select internal.audit_append('role.assigned', 'role_assignment', tests.uid('u-member')::text, null, tests.uid('u-member'), 'messages.audit.roleAssigned', '{}', '{}', null, true);
  insert into public.role_assignments (user_id, role, scope_level, chapter_ids, source)
  values (tests.uid('u-member'), 'ch_sec', 'chapter', array['c0a00000-0000-4000-8000-000000000001']::uuid[], 'manual') $$), 'ok',
  'the matching audit row (entity type, action and key) satisfies the guard');

-- request ids: replay, reuse, another actor
create temp table inp as
select jsonb_build_object('slug', 'audit-test-' || n, 'name', internal.loc('Audit test', 'Тест'), 'city', internal.loc('Ruse', 'Русе'),
  'description', internal.loc('', ''), 'foundedAt', null,
  'meeting', jsonb_build_object('schedule', internal.loc('Weekly', 'Седмично'), 'venue', internal.loc('Hall', 'Зала'), 'address', internal.loc('', ''), 'notes', null),
  'status', 'active', 'imageUrl', null) as j, n
from (values (1), (2)) v (n);
grant select on inp to authenticated;

select ok(tests.rows_as('x-nat-officer', $$ select public.create_chapter((select j from inp where n = 1), '00000000-0000-4000-8000-0000000000b1') as r $$) is not null, 'a first request succeeds');
select ok(tests.rows_as('x-nat-officer', $$ select public.create_chapter((select j from inp where n = 1), '00000000-0000-4000-8000-0000000000b1') as r $$) is not null, 'the replay returns the DTO again');
select is((select count(*)::int from public.audit_log where request_id = '00000000-0000-4000-8000-0000000000b1'), 1, 'a replay by the same actor and action writes no second audit row');
select is((select count(*)::int from public.chapters where slug = 'audit-test-1'), 1, 'a replay creates no second chapter');
select ok(tests.rows_as('u-admin', $$ select public.create_chapter((select j from inp where n = 2), '00000000-0000-4000-8000-0000000000b1') as r $$) is not null, 'another actor with the same request id is an independent request');
select is((select count(*)::int from public.audit_log where request_id = '00000000-0000-4000-8000-0000000000b1'), 2, 'the other actor wrote their own audit row');
select ok(tests.throws_code('x-nat-officer', $$ select public.update_chapter('c0a00000-0000-4000-8000-000000000001', (select j from inp where n = 1), '00000000-0000-4000-8000-0000000000b1') $$, 'PT409', 'dbCore.errors.requestIdReused'),
  'the same actor and request id for another action is PT409 requestIdReused');
select is(internal.audit_append('member.status_changed', 'member', tests.uid('x-locked-suspended')::text, null, tests.uid('x-locked-suspended'), 'messages.audit.memberStatusChanged', '{}', '{}', tests.uid('x-locked-suspended'), false, '00000000-0000-4000-8000-0000000000c1') > 0, true, 'a locked actor has an earlier audited request');
select ok(tests.throws_code('x-locked-suspended', $$ select public.set_member_status(tests.uid('u-s08'), 'suspended', 'a valid reason', '00000000-0000-4000-8000-0000000000c1') $$, 'PT403', 'dbCore.errors.forbidden'),
  'a locked actor replaying gets account_inactive');

-- contact sync: auth.users -> member_private only with confirmed values
create temp table contact_before as
select phone, email::text as email from public.member_private where user_id = tests.uid('u-member');
update auth.users set phone = '+359000000991', phone_confirmed_at = null where id = tests.uid('u-member');
update auth.users set email = 'changed.member@example.org', email_confirmed_at = null where id = tests.uid('u-member');
select is((select phone from public.member_private where user_id = tests.uid('u-member')), (select phone from contact_before), 'an unconfirmed phone change never reaches member_private');
select is((select email::text from public.member_private where user_id = tests.uid('u-member')), (select email from contact_before), 'an unconfirmed e-mail change never reaches member_private');
select is((select count(*)::int from public.audit_log where action in ('member.phone_changed', 'member.email_changed')), 0, 'unconfirmed changes write no audit row');
update auth.users set phone_confirmed_at = internal.now() where id = tests.uid('u-member');
select is((select phone from public.member_private where user_id = tests.uid('u-member')), '+359000000991', 'a confirmed phone reaches member_private');
select is((select count(*)::int from public.audit_log where action = 'member.phone_changed' and subject_user_id = tests.uid('u-member')), 1, 'a confirmed phone change writes exactly one audit row');
update auth.users set email_confirmed_at = internal.now() where id = tests.uid('u-member');
select is((select email::text from public.member_private where user_id = tests.uid('u-member')), 'changed.member@example.org', 'a confirmed e-mail reaches member_private');
select is((select count(*)::int from public.audit_log where action = 'member.email_changed' and subject_user_id = tests.uid('u-member')), 1, 'a confirmed e-mail change writes exactly one audit row');
select is((select count(*)::int from public.audit_log where summary::text like '%0000000991%' or metadata::text like '%0000000991%' or summary::text like '%changed.member%' or metadata::text like '%changed.member%'), 0, 'audit rows hold no raw phone number or e-mail address');
select is(pg_temp.commit_check('select 1'), 'ok', 'the sync audit rows satisfy the commit-time guard of member_private and members');
select ok(tests.notified(tests.uid('u-member'), 'dbCore.notifications.phoneChanged'), 'the member is notified of a phone change');
select ok(tests.notified(tests.uid('u-member'), 'dbCore.notifications.emailChanged'), 'the member is notified of an e-mail change');

select * from finish();
rollback;
