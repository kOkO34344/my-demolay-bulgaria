-- Production bootstrap (band 93): service_bootstrap_first_admin and service_chapter_create. The seeded database holds
-- a system administrator, so the test ends that role first (its commit-time guard is lifted for this transaction).
-- Synthetic data only; everything rolls back.
begin;
select plan(39);
select tests.set_now('2026-12-23 09:00:00+00');

create function pg_temp.err(q text) returns text language plpgsql as $$
declare v_state text; v_msg text;
begin
  perform tests.as_service();
  begin
    execute q;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    perform tests.reset();
    return v_state || '|' || v_msg;
  end;
  perform tests.reset();
  return 'no error';
end $$;

insert into auth.users (id, email) values (tests.uid('boot:first'), 'First.Admin@example.org'), (tests.uid('boot:second'), 'second.admin@example.org');

-- privileges ----------------------------------------------------------------------------------------------------
select is_empty($$ select f from unnest(array['public.service_bootstrap_first_admin(uuid,text,text,uuid)', 'public.service_chapter_create(uuid,jsonb,text,uuid)']) f
  where has_function_privilege('public'::name, f::regprocedure, 'execute') or has_function_privilege('anon', f::regprocedure, 'execute')
     or has_function_privilege('authenticated', f::regprocedure, 'execute') $$, 'neither function is executable by PUBLIC, anon or authenticated');
select is_empty($$ select f from unnest(array['public.service_bootstrap_first_admin(uuid,text,text,uuid)', 'public.service_chapter_create(uuid,jsonb,text,uuid)']) f
  where not has_function_privilege('service_role', f::regprocedure, 'execute') $$, 'both functions execute for service_role');
select is_empty($$ select f from unnest(array['public.service_bootstrap_first_admin(uuid,text,text,uuid)', 'public.service_chapter_create(uuid,jsonb,text,uuid)']) f
  join pg_proc p on p.oid = f::regprocedure where p.prosecdef <> true or not coalesce(array_to_string(p.proconfig, ',') like '%search_path=""%', false) $$,
  'both are definer functions with an empty search_path');
select is((select array_agg(name order by name) from tests.lint_allow where kind = 'service_function' and domain = 'bootstrap'),
  array['public.service_bootstrap_first_admin', 'public.service_chapter_create'], 'the allow rows match');

-- refused: a sysadmin exists (the seeded one) ------------------------------------------------------------------------
select is(pg_temp.err(format('select public.service_bootstrap_first_admin(%L, %L, %L)', tests.uid('boot:first'), 'First', 'Admin')),
  'PT409|dbCore.errors.bootstrapClosed', 'refused with PT409 while a system administrator exists');
select is((select count(*)::int from public.members where user_id = tests.uid('boot:first')), 0, 'the refusal created no member');

-- refused for anon and authenticated (even for a sysadmin) -------------------------------------------------------------
select ok(tests.throws_code('anon', format('select public.service_bootstrap_first_admin(%L, %L, %L)', tests.uid('boot:first'), 'First', 'Admin'), '42501'), 'anon cannot call it');
select ok(tests.throws_code('u-admin', format('select public.service_bootstrap_first_admin(%L, %L, %L)', tests.uid('boot:first'), 'First', 'Admin'), '42501'), 'a sysadmin cannot call it as himself');
select ok(tests.throws_code('u-member', format('select public.service_bootstrap_first_admin(%L, %L, %L)', tests.uid('boot:first'), 'First', 'Admin'), '42501'), 'a member cannot call it');
select ok(tests.throws_code('anon', format('select public.service_chapter_create(%L, %L::jsonb, %L)', tests.uid('u-admin'), '{}', '066501'), '42501'), 'anon cannot create a chapter through the service function');
select ok(tests.throws_code('u-admin', format('select public.service_chapter_create(%L, %L::jsonb, %L)', tests.uid('u-admin'), '{}', '066501'), '42501'), 'a sysadmin cannot call the chapter function as himself');

-- end every open sysadmin role (the guard is lifted for the transaction) -----------------------------------------------
alter table public.role_assignments disable trigger require_audit;
update public.role_assignments set ended_at = internal.now(), ended_by = null, ended_reason = 'test' where role = 'sysadmin' and ended_at is null;
alter table public.role_assignments enable trigger require_audit;
select is((select count(*)::int from public.role_assignments where role = 'sysadmin' and ended_at is null), 0, 'no open sysadmin role remains');

-- chapter creation needs an actor with system.manage ---------------------------------------------------------------------
select is(pg_temp.err(format('select public.service_chapter_create(%L, %L::jsonb, %L)', tests.uid('u-admin'), '{}', '066501')),
  'PT403|dbCore.errors.forbidden', 'without a system administrator no actor passes the chapter function');

create temp table audit_mark as select coalesce(max(seq), 0) as seq from public.audit_log;
create temp table counts_before as select (select count(*) from public.members) as members, (select count(*) from public.role_assignments) as roles;

-- invalid input -------------------------------------------------------------------------------------------------------
select is(pg_temp.err(format('select public.service_bootstrap_first_admin(%L, %L, %L)', tests.uid('boot:first'), '  ', 'Admin')),
  'PT422|dbCore.errors.invalidInput', 'a blank first name is refused');
select is(pg_temp.err(format('select public.service_bootstrap_first_admin(%L, %L, %L)', gen_random_uuid(), 'No', 'Account')),
  'PT404|dbCore.errors.notFound', 'an unknown auth user is refused');
select is((select count(*)::int from public.audit_log where seq > (select seq from audit_mark)), 0, 'the refusals wrote no audit row');

-- the bootstrap -----------------------------------------------------------------------------------------------------
create temp table boot as select tests.rows_as('service', format('select public.service_bootstrap_first_admin(%L, %L, %L, %L) as r',
  tests.uid('boot:first'), ' First ', 'Admin', '93000000-0000-4000-8000-0000000000b1')) -> 0 -> 'r' as r;
select is((select r ->> 'role' from boot), 'sysadmin', 'the call returns the sysadmin role');
select is((select r ->> 'memberType' from boot), 'advisor', 'the member is an advisor');
select is((select (member_type, status, is_fictional, first_name_en, last_name_en)::text from public.members where user_id = tests.uid('boot:first')),
  '(advisor,active,f,First,Admin)', 'an active, real advisor member with trimmed names');
select is((select c.kind from public.members m join public.chapters c on c.id = m.chapter_id where m.user_id = tests.uid('boot:first')), 'at_large',
  'the home chapter is the hidden at-large chapter');
select is((select email::text from public.member_private where user_id = tests.uid('boot:first')), 'first.admin@example.org', 'the contact row carries the lower-cased auth email');
select is((select count(*)::int from public.member_status_events where user_id = tests.uid('boot:first') and to_status = 'active' and reason = 'production_bootstrap'), 1,
  'the status event is written');
select is((select (role, scope_level, chapter_ids is null, source, ended_at is null)::text from public.role_assignments where user_id = tests.uid('boot:first')),
  '(sysadmin,system,t,manual,t)', 'one open sysadmin role at system scope');
select is(((select count(*) from public.members) - (select members from counts_before))::int, 1, 'exactly one member was created');
select is(((select count(*) from public.role_assignments) - (select roles from counts_before))::int, 1, 'exactly one role was created');
select is((select array_agg(action order by action) from public.audit_log where seq > (select seq from audit_mark)),
  array['member.admin_bootstrapped', 'role.assigned'], 'two audit rows: the bootstrap and the role (one per guarded entity)');
select is((select count(*)::int from public.audit_log where seq > (select seq from audit_mark) and actor_id is not null), 0, 'both audit rows are system rows');
select is((select count(*)::int from public.audit_log where action = 'member.admin_bootstrapped' and request_id = '93000000-0000-4000-8000-0000000000b1'), 1,
  'the request id is on the bootstrap row');
select is((select internal.audit_verify()), null, 'the audit chain still verifies');

-- the new administrator is usable ----------------------------------------------------------------------------------------
select is(tests.rows_as('boot:first', $$ select app.is_active() as v $$), '[{"v": true}]'::jsonb, 'app.is_active is true for the new administrator');
select is(tests.rows_as('boot:first', $$ select app.can_national('system.manage') as v $$), '[{"v": true}]'::jsonb, 'the new administrator holds system.manage');
select is(internal.can_for(tests.uid('boot:first'), 'system.manage', '{}', internal.now()), true, 'internal.can_for agrees');

-- refused the second time ---------------------------------------------------------------------------------------------
select is(pg_temp.err(format('select public.service_bootstrap_first_admin(%L, %L, %L)', tests.uid('boot:second'), 'Second', 'Admin')),
  'PT409|dbCore.errors.bootstrapClosed', 'the second call is refused with PT409');
select is((select count(*)::int from public.members where user_id = tests.uid('boot:second')), 0, 'the second call created no member');

-- chapters through the bootstrapped administrator ---------------------------------------------------------------------------
create function pg_temp.chap(slug text) returns jsonb language sql as $$
  select jsonb_build_object('slug', slug, 'name', jsonb_build_object('en', 'Boot Chapter ' || slug, 'bg', 'Тестова обител ' || slug),
    'city', jsonb_build_object('en', 'Testville', 'bg', 'Тествил'), 'status', 'active', 'description', jsonb_build_object('en', '', 'bg', ''),
    'meeting', jsonb_build_object('schedule', jsonb_build_object('en', 'Monthly', 'bg', 'Месечно'), 'venue', jsonb_build_object('en', 'Hall', 'bg', 'Зала')))
$$;
create temp table ch1 as select tests.rows_as('service', format('select public.service_chapter_create(%L, %L::jsonb, %L) as r',
  tests.uid('boot:first'), pg_temp.chap('boot-one'), '066501')) -> 0 -> 'r' as r;
select is((select (r ->> 'created', r ->> 'mapped')::text from ch1), '(true,true)', 'a new chapter is created and its code mapped');
select is((select count(*)::int from public.registry_chapter_codes rc join public.chapters c on c.id = rc.chapter_id where c.slug = 'boot-one' and rc.code = '066501'), 1, 'the registry code points at the chapter');
select is((select count(*)::int from public.audit_log where action in ('chapter.created', 'chapter.code_mapped') and seq > (select seq from audit_mark)), 2, 'one audit row for the chapter and one for the code');
create temp table ch2 as select tests.rows_as('service', format('select public.service_chapter_create(%L, %L::jsonb, %L) as r',
  tests.uid('boot:first'), pg_temp.chap('boot-one'), '066501')) -> 0 -> 'r' as r;
select is((select (r ->> 'created', r ->> 'mapped')::text from ch2), '(false,false)', 'a second run changes nothing');
select is(pg_temp.err(format('select public.service_chapter_create(%L, %L::jsonb, %L)', tests.uid('boot:first'), pg_temp.chap('boot-two'), '066501')),
  'PT409|admin.errors.chapterCodeTaken', 'a code already linked to another chapter is refused');

select * from finish();
rollback;
