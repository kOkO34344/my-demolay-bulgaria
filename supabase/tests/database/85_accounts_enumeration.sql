-- Accounts (M3.5): nothing reveals who has an account (enumeration), and no payload leaks an e-mail
-- or username outside verification_list and the owner's own get_me (bug 2).
begin;
select plan(15);
select tests.set_now('2026-06-01T00:00:00Z');

create function pg_temp.pl(over jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('memberType', 'active', 'firstName', 'Enum', 'lastName', 'Test', 'birthDate', '2009-03-03',
    'chapterId', 'c0a00000-0000-4000-8000-000000000001', 'demId', 'DEM-E-0001', 'email', 'enum.new@example.org', 'phone', '+359000000971',
    'password', 'Str0ng!Passw0rd', 'consents', jsonb_build_object('privacy', true, 'terms', true, 'photo', false),
    'consentVersions', jsonb_build_object('privacy', '2026-09', 'terms', '2026-09', 'photo', '2026-09')) || over
$$;
create function pg_temp.start_as(pl jsonb, ip text) returns jsonb language sql as $$
  select tests.rows_as('service', format('select public.signup_start(%L::jsonb, %L, %L::bytea, %L::bytea) as r', pl, ip, '\xe1', '\xb1')) -> 0 -> 'r'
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

-- signup_start answers alike for a new and an existing e-mail or phone
create temp table st_new as select pg_temp.start_as(pg_temp.pl(), '10.9.0.1') as r;
create temp table st_old as select pg_temp.start_as(pg_temp.pl(jsonb_build_object('email', (select email::text from public.member_private where user_id = tests.uid('u-s03')), 'phone', (select phone from public.member_private where user_id = tests.uid('u-s03')))), '10.9.0.2') as r;
select is(tests.keys((select r from st_old)), tests.keys((select r from st_new)), 'signup_start returns the same keys for an existing e-mail and phone');
select is((select r ->> 'expiresAt' from st_old), (select r ->> 'expiresAt' from st_new), 'and the same expiry');

-- finalize answers alike (same response for new and existing e-mail), and writes nothing for an existing one
create function pg_temp.verified_draft(pl jsonb, ip text) returns uuid language plpgsql as $$
declare v_id uuid := (pg_temp.start_as(pl, ip) ->> 'signupId')::uuid;
begin
  perform tests.rows_as('service', format('select public.signup_verify(%L, %L::bytea, %L::bytea) as r', v_id, '\xe1', '\xb1'));
  return v_id;
end $$;
create temp table d_new as select pg_temp.verified_draft(pg_temp.pl('{"email":"enum.fresh@example.org","phone":"+359000000972"}'), '10.9.0.3') as id;
create temp table d_old as select pg_temp.verified_draft(pg_temp.pl(jsonb_build_object('email', (select email::text from public.member_private where user_id = tests.uid('u-s03')), 'phone', '+359000000973')), '10.9.0.4') as id;
insert into auth.users (id, email) values ('70000000-0000-4000-8000-0000000000b8', 'enum.fresh@example.org'), ('70000000-0000-4000-8000-0000000000b9', 'enum.dup@example.org');
create temp table fin_new as select tests.rows_as('service', format('select public.signup_finalize(%L, %L) as r', (select id from d_new), '70000000-0000-4000-8000-0000000000b8')) -> 0 -> 'r' as r;
create temp table fin_old as select tests.rows_as('service', format('select public.signup_finalize(%L, %L) as r', (select id from d_old), '70000000-0000-4000-8000-0000000000b9')) -> 0 -> 'r' as r;
select is((select r from fin_old), (select r from fin_new), 'finalize answers identically for a new and an existing e-mail');
select is((select count(*)::int from public.members where user_id = '70000000-0000-4000-8000-0000000000b9'), 0, 'an existing e-mail creates no second member');
select is((select count(*)::int from public.signup_drafts where id in ((select id from d_old), (select id from d_new))), 0, 'both drafts are deleted');
select is((select count(*)::int from public.members where user_id = '70000000-0000-4000-8000-0000000000b8'), 1, 'the new e-mail creates the member');

-- invitation_preview: one uniform error for unknown, used, revoked and expired tokens
select is(pg_temp.err('select public.invitation_preview(''seed-token-accepted'')', 'anon'), pg_temp.err('select public.invitation_preview(''seed-token-unknown'')', 'anon'), 'a used and an unknown token fail identically');
select is(pg_temp.err('select public.invitation_preview(''seed-token-revoked'')', 'anon'), pg_temp.err('select public.invitation_preview(''seed-token-expired'')', 'anon'), 'a revoked and an expired token fail identically');

-- bug 2: no username or e-mail in the roster-like payloads of this item
select is(tests.rows_as('u-s01', 'select public.onboarding_insights(''c0a00000-0000-4000-8000-000000000001'') as r')::text ~* '(@|username|email)', false, 'bug 2: insights carry no username or e-mail');
select is(tests.rows_as('anon', 'select public.signup_options() as r')::text ~* '(@|username|email)', false, 'bug 2: signup_options carries no username or e-mail');
select is(tests.rows_as('u-national-officer', 'select public.verification_list() as r')::text ~ 'username', false, 'bug 2: verification_list returns e-mail but never a username');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and pg_get_function_result(p.oid) like 'TABLE%' and p.proname in ('signup_options', 'invitation_list', 'verification_list')), 0, 'the item''s RPCs are jsonb builders with explicit keys');
select is(tests.rows_as('u-officer', 'select public.invitation_list() as r')::text ~* '(username|token_hash)', false, 'bug 2: invitation_list carries no username or token hash');

-- verification_list is not reachable without the permission
select ok(tests.throws_code('anon', 'select public.verification_list()', '42501'), 'anon is refused by verification_list');
select ok(tests.throws_code('x-senior', 'select public.verification_list()', 'PT403'), 'a senior without account.verify gets PT403');

select * from finish();
rollback;
