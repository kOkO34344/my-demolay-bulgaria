-- Message language (M4a.2): members.language and signup_drafts.language (bg or en, default bg), get_me returns it,
-- update_own_profile accepts it, signup_start stores it in the draft and signup_finalize copies it to the member.
begin;
select plan(32);
select tests.set_now('2026-06-01T00:00:00Z');
-- The services seed (M4b.1) sets u-parent to en; this file starts from the column default for everyone.
update public.members set language = 'bg' where user_id = tests.uid('u-parent');

create function pg_temp.err(p text, q text) returns text language plpgsql as $$
declare v_state text; v_msg text; v_detail text;
begin
  perform tests.as_persona(p);
  begin
    execute q;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text, v_detail = pg_exception_detail;
    perform tests.reset();
    return v_state || '|' || v_msg || '|' || coalesce(v_detail, '');
  end;
  perform tests.reset();
  return 'ok';
end $$;
create function pg_temp.lang(p text) returns text language sql as $$
  select language from public.members where user_id = tests.uid(p)
$$;
create function pg_temp.pl(over jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('memberType', 'active', 'firstName', 'Test', 'lastName', 'Applicant', 'birthDate', '2009-03-03',
    'chapterId', 'c0a00000-0000-4000-8000-000000000001', 'demId', 'DEM-T-0001', 'email', 'lang@example.org', 'phone', '+359000000931',
    'password', 'Str0ng!Passw0rd', 'consents', jsonb_build_object('privacy', true, 'terms', true, 'photo', false),
    'consentVersions', jsonb_build_object('privacy', '2026-09', 'terms', '2026-09', 'photo', '2026-09')) || over
$$;
create function pg_temp.draft(pl jsonb, ip text) returns uuid language sql as $$
  select (tests.rows_as('service', format('select public.signup_start(%L::jsonb, %L, %L::bytea, %L::bytea) as r', pl, ip, '\xe1', '\xb1')) -> 0 -> 'r' ->> 'signupId')::uuid
$$;

-- the column
select is((select column_default from information_schema.columns where table_schema = 'public' and table_name = 'members' and column_name = 'language'), '''bg''::text', 'members.language defaults to bg');
select is((select is_nullable from information_schema.columns where table_schema = 'public' and table_name = 'members' and column_name = 'language'), 'NO', 'members.language is not null');
select is((select column_default from information_schema.columns where table_schema = 'public' and table_name = 'signup_drafts' and column_name = 'language'), '''bg''::text', 'signup_drafts.language defaults to bg');
select is((select count(*)::int from pg_constraint c where c.conrelid in ('public.members'::regclass, 'public.signup_drafts'::regclass)
            and c.contype = 'c' and pg_get_constraintdef(c.oid) like '%language%'), 2, 'both columns carry a check constraint on language');
select throws_ok($$ update public.members set language = 'fr' where user_id = tests.uid('u-member') $$, '23514', null, 'a language other than bg or en violates the check');
select is((select count(*)::int from public.members where language <> 'bg'), 0, 'every seeded member is bg');
select ok(col_description('public.members'::regclass, (select attnum from pg_attribute where attrelid = 'public.members'::regclass and attname = 'language')) is not null, 'the column has a comment');

-- get_me
select is(tests.rows_as('u-member', 'select public.get_me() as r') -> 0 -> 'r' ->> 'language', 'bg', 'get_me returns language');
select is((select count(*)::int from (values ('u-member'), ('u-officer'), ('u-parent'), ('u-admin'), ('u-national-officer'), ('x-multi')) v(p)
            where tests.rows_as(v.p, 'select public.get_me() as r') -> 0 -> 'r' ? 'language'), 6, 'get_me returns language for every persona tried');
select is(tests.rows_as('u-officer', format('select public.get_member(%L) as r', tests.uid('u-s03'))) -> 0 -> 'r' ? 'language', false, 'get_member does not return language');

-- update_own_profile
create temp table up1 on commit drop as
select tests.rows_as('u-member', 'select public.update_own_profile(''{"language":"en"}'', ''00000000-0000-4000-8000-0000000000a1'') as r') -> 0 -> 'r' as j;
select is((select j ->> 'language' from up1), 'en', 'update_own_profile returns the new language');
select is(pg_temp.lang('u-member'), 'en', 'update_own_profile({"language":"en"}) changes the caller');
select is((select count(*)::int from public.members where language = 'en'), 1, 'and nobody else');
select is(tests.rows_as('u-member', 'select public.get_me() as r') -> 0 -> 'r' ->> 'language', 'en', 'get_me returns the new language');
select is(tests.rows_as('u-member', 'select public.update_own_profile(''{"language":"bg"}'') as r') -> 0 -> 'r' ->> 'language', 'bg', 'bg is accepted');
select is(pg_temp.err('u-member', 'select public.update_own_profile(''{"language":"fr"}'')'), 'PT422|dbCore.errors.invalidInput|{"language": "invalid"}', 'fr is refused with PT422 and a field error');
select is(pg_temp.err('u-member', 'select public.update_own_profile(''{"language":7}'')') like 'PT422|dbCore.errors.invalidInput|%', true, 'a non-string language is refused');
select is(pg_temp.err('u-member', 'select public.update_own_profile(''{"language":null}'')') like 'PT422|dbCore.errors.invalidInput|%', true, 'null is refused');
select is(pg_temp.lang('u-member'), 'bg', 'a refused value changes nothing');
select is(tests.rows_as('u-member', 'select public.update_own_profile(''{"language":"en","bio":"Hello"}'') as r') -> 0 -> 'r' ->> 'bio', 'Hello', 'language and bio can be changed together');
select is(pg_temp.err('u-member', 'select public.update_own_profile(''{"locale":"en"}'')') like 'PT422|dbCore.errors.invalidInput|%', true, 'other unknown keys are still refused');

-- a parent changes their own language only, never a linked child's
select is((select count(*)::int from public.parent_child_links where parent_id = tests.uid('u-parent') and ended_at is null), 1, 'u-parent has a linked child');
create temp table child on commit drop as select l.child_id as uid, m.language as before from public.parent_child_links l join public.members m on m.user_id = l.child_id where l.parent_id = tests.uid('u-parent') and l.ended_at is null;
select tests.rows_as('u-parent', 'select public.update_own_profile(''{"language":"en"}'') as r');
select is((select language from public.members where user_id = tests.uid('u-parent')), 'en', 'the parent''s own language changes');
select is((select language from public.members where user_id = (select uid from child)), (select before from child), 'the linked child''s language does not');
select is(pg_temp.err('u-parent', format('update public.members set language = ''en'' where user_id = %L', (select uid from child))), '42501|permission denied for table members|', 'a parent has no write grant on members');

-- audit: members is a guarded table, so a language change is audited like a bio change (field names only)
select is((select count(*)::int from public.audit_log where action = 'member.profile_updated' and subject_user_id = tests.uid('u-member') and request_id = '00000000-0000-4000-8000-0000000000a1'), 1, 'a language change writes the same member.profile_updated row as a bio change');
select is((select metadata -> 'fields' from public.audit_log where request_id = '00000000-0000-4000-8000-0000000000a1'), '["language"]'::jsonb, 'the row names the field and holds no value');

-- signup_start and signup_finalize
create temp table d1 on commit drop as select pg_temp.draft(pg_temp.pl('{"language":"en"}'), '10.0.2.1') as id;
select is((select language from public.signup_drafts where id = (select id from d1)), 'en', 'signup_start stores en');
create temp table d2 on commit drop as select pg_temp.draft(pg_temp.pl('{"email":"l2@example.org","phone":"+359000000932","language":"fr"}'), '10.0.2.2') as id;
select is((select language from public.signup_drafts where id = (select id from d2)), 'bg', 'a foreign value becomes bg');
create temp table d3 on commit drop as select pg_temp.draft(pg_temp.pl('{"email":"l3@example.org","phone":"+359000000933"}'), '10.0.2.3') as id;
select is((select language from public.signup_drafts where id = (select id from d3)), 'bg', 'a missing value becomes bg');
update public.signup_drafts set verified_at = internal.now() where id in (select id from d1 union all select id from d3);
insert into auth.users (id, email) values ('70000000-0000-4000-8000-0000000000c1', 'lang@example.org'), ('70000000-0000-4000-8000-0000000000c3', 'l3@example.org');
select tests.rows_as('service', format('select public.signup_finalize(%L, %L) as r', (select id from d1), '70000000-0000-4000-8000-0000000000c1'));
select tests.rows_as('service', format('select public.signup_finalize(%L, %L) as r', (select id from d3), '70000000-0000-4000-8000-0000000000c3'));
select is((select language from public.members where user_id = '70000000-0000-4000-8000-0000000000c1'), 'en', 'signup_finalize copies en to the new member');
select is((select language from public.members where user_id = '70000000-0000-4000-8000-0000000000c3'), 'bg', 'and bg for a draft without a language');

select * from finish();
rollback;
