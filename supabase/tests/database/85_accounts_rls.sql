-- Accounts (M3.5): who can read what. anon, ordinary members, chapter staff, national staff, locked
-- accounts; minors' onboarding answers; direct writes; contact data (bug 6).
begin;
select plan(33);
select tests.set_now('2026-06-01T00:00:00Z');

create function pg_temp.ids(p text, q text) returns text[] language sql as $$
  select coalesce(array_agg(r ->> 'id' order by r ->> 'id'), '{}') from jsonb_array_elements(tests.rows_as(p, q)) r
$$;

-- anon
select is(jsonb_array_length(tests.rows_as('anon', 'select kind from public.consent_documents')), 7, 'anon reads the consent documents (three current versions and four earlier ones)');
select ok(tests.throws_code('anon', 'select id from public.invitations', '42501'), 'anon cannot read invitations');
select ok(tests.throws_code('anon', 'select id from public.signup_drafts', '42501'), 'anon cannot read signup drafts');
select ok(tests.throws_code('anon', 'select user_id from public.signup_requests', '42501'), 'anon cannot read signup requests');
select ok(tests.throws_code('anon', 'select user_id from public.onboarding_answers', '42501'), 'anon cannot read onboarding answers');
select ok(tests.throws_code('anon', 'select key from public.rate_limits', '42501'), 'anon cannot read rate limits');

-- ordinary member and linked parent
select is(jsonb_array_length(tests.rows_as('u-member', 'select id from public.invitations')), 0, 'an ordinary member sees no invitation');
select is(jsonb_array_length(tests.rows_as('u-par1', 'select id from public.invitations')), 0, 'a linked parent sees no invitation');
select ok(tests.throws_code('u-member', 'select user_id from public.signup_requests', '42501'), 'an ordinary member cannot read signup requests');
select ok(tests.throws_code('u-member', 'select id from public.signup_drafts', '42501'), 'an ordinary member cannot read signup drafts');
select is(tests.rows_as('u-member', 'select user_id from public.onboarding_answers'), jsonb_build_array(jsonb_build_object('user_id', tests.uid('u-member'))),
  'onboarding answers: a member sees their own row only');
select is(jsonb_array_length(tests.rows_as('u-par1', 'select user_id from public.onboarding_answers')), 1, 'a linked parent sees only their own answers, not the child''s');
select ok(tests.throws_code('u-officer', 'select token_hash from public.invitations', '42501'), 'token_hash cannot be selected, even by the secretary');

-- chapter staff: the visible set equals the invitations RLS set; chapters are isolated
select is(pg_temp.ids('u-officer', 'select id from public.invitations'),
  array['70000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000002', '70000000-0000-4000-8000-000000000003',
        '70000000-0000-4000-8000-000000000004', '70000000-0000-4000-8000-000000000005', '70000000-0000-4000-8000-000000000006'],
  'the ch-1 secretary sees the six ch-1 invitations and not the ch-2 one');
select is(pg_temp.ids('x-ch2-chairman', 'select id from public.invitations'), array['70000000-0000-4000-8000-000000000007'], 'the ch-2 chairman sees only the ch-2 invitation');
select is(pg_temp.ids('u-s12', 'select id from public.invitations'), pg_temp.ids('u-officer', 'select id from public.invitations'), 'the ch-1 chairman (member.access.manage) sees the same set');
select is(jsonb_array_length(tests.rows_as('u-s01', 'select id from public.invitations')), 0, 'the master councilor (neither permission) sees no invitation');
select is(jsonb_array_length(tests.rows_as('u-national-officer', 'select id from public.invitations')), 7, 'a national coordinator sees the invitations of every chapter');
select is(jsonb_array_length(tests.rows_as('u-admin', 'select id from public.invitations')), 7, 'the system administrator sees every invitation');

-- locked accounts holding a role
select is(jsonb_array_length(tests.rows_as('x-locked-pending', 'select id from public.invitations')), 0, 'a pending account holding ch_sec sees no invitation');
select is(jsonb_array_length(tests.rows_as('x-locked-suspended', 'select id from public.invitations')), 0, 'a suspended account holding ch_sec sees no invitation');
select is(jsonb_array_length(tests.rows_as('x-locked-expelled', 'select id from public.invitations')), 0, 'an expelled account holding ch_sec sees no invitation');

-- minors' answers are unreachable by staff, even the system administrator
select is(jsonb_array_length(tests.rows_as('u-admin', format('select user_id from public.onboarding_answers where user_id = %L', tests.uid('u-s03')))), 0,
  'the system administrator cannot read a minor''s onboarding answers');
select is(jsonb_array_length(tests.rows_as('u-s12', format('select user_id from public.onboarding_answers where user_id = %L', tests.uid('u-s03')))), 0,
  'the chairman of the minor''s chapter cannot read them either');
select is(jsonb_array_length(tests.rows_as('u-national-officer', 'select user_id from public.onboarding_answers')), 0, 'a national coordinator reads no onboarding answers at all');

-- direct writes
select ok(tests.throws_code('u-officer', $$ insert into public.invitations (token_hash, email, first_name, last_name, member_type, chapter_id, invited_by, inviter_name, expires_at)
  values (sha256('z'), 'z@example.org', 'Z', 'Z', 'active', 'c0a00000-0000-4000-8000-000000000001', tests.uid('u-officer'), '{}', '2099-01-01') $$, '42501'),
  'a direct insert into invitations is a privilege error');
select ok(tests.throws_code('u-officer', $$ update public.invitations set status = 'revoked' $$, '42501'), 'a direct update of invitations is a privilege error');
select ok(tests.throws_code('u-member', $$ update public.onboarding_answers set interests = '{}' $$, '42501'), 'a direct update of onboarding answers is a privilege error');
select ok(tests.throws_code('u-member', $$ insert into public.onboarding_answers (user_id, member_type) values (tests.uid('x-senior'), 'senior') $$, '42501'), 'a direct insert into onboarding answers is a privilege error');
select ok(tests.throws_code('u-member', $$ delete from public.onboarding_answers $$, '42501'), 'a direct delete of onboarding answers is a privilege error');
select ok(tests.throws_code('u-member', $$ insert into public.member_consents (user_id, kind, version) values (tests.uid('u-member'), 'photo', '2026-09') $$, '42501'), 'consents are not directly writable');
select ok(tests.throws_code('u-member', $$ update public.member_private set phone = '+359000000999' where user_id = tests.uid('u-member') $$, '42501'),
  'bug 6: a direct update of member_private.phone as authenticated is a privilege error (no phone-change RPC exists in this item)');
select is((select count(*)::int from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like '%phone%' or p.proname like '%contact%')
            and p.proname not in ('custom_access_token_hook', 'service_phone_verification', 'member_phone_set')), 0,
  'bug 6: no phone or contact change function exists (besides the email-only switch: member_phone_set refuses while SMS is on, see 93_people_phone_switch)');

select * from finish();
rollback;
