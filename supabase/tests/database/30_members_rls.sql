-- Members, privacy and visibility: anon is denied everywhere, a member sees only their own row, staff
-- see their chapter only, minors' private data is unreachable, the directory hides hidden members.
begin;
select plan(39);

-- anon: denied everywhere
select ok(tests.throws_code('anon', 'select * from public.members', '42501'), 'anon cannot read members');
select ok(tests.throws_code('anon', 'select * from public.member_private', '42501'), 'anon cannot read member_private');
select ok(tests.throws_code('anon', 'select * from public.audit_log', '42501'), 'anon cannot read audit_log');
select ok(tests.throws_code('anon', 'select * from public.notifications', '42501'), 'anon cannot read notifications');
select ok(tests.throws_code('anon', 'select public.get_me()', '42501'), 'anon cannot call get_me');
select ok(tests.throws_code('anon', 'select * from public.chapters', '42501'), 'anon cannot read chapters directly');
select is(jsonb_array_length(tests.rows_as('anon', 'select slug from public.public_chapters')), 5, 'anon reads the active chapters through public_chapters');

-- an ordinary member sees only their own members row and nobody else's private data
select is(tests.rows_as('u-member', 'select user_id from public.members'),
          jsonb_build_array(jsonb_build_object('user_id', tests.uid('u-member'))), 'a member sees only their own members row');
select is(tests.rows_as('u-member', 'select user_id from public.member_private'),
          jsonb_build_array(jsonb_build_object('user_id', tests.uid('u-member'))), 'a member sees only their own member_private row');
select is(tests.rows_as('u-parent', 'select count(*)::int as n from public.members where user_id <> tests.uid(''u-parent'')'),
          '[{"n": 0}]'::jsonb, 'a parent sees no other member row');

-- directory
select is(
  (select jsonb_agg(e ->> 'id' order by e ->> 'id') from jsonb_array_elements(tests.rows_as('u-member', $$ select public.directory('c0a00000-0000-4000-8000-000000000001') as d $$) -> 0 -> 'd') e),
  (select jsonb_agg(user_id::text order by user_id::text) from public.members where chapter_id = 'c0a00000-0000-4000-8000-000000000001' and status = 'active' and show_in_directory and member_type <> 'parent' or (chapter_id = 'c0a00000-0000-4000-8000-000000000001' and status = 'active' and show_in_directory and member_type = 'parent')),
  'directory() lists the active, directory-listed members of the chapter');
select is(
  (select count(*)::int from jsonb_array_elements(tests.rows_as('u-member', $$ select public.directory('c0a00000-0000-4000-8000-000000000001') as d $$) -> 0 -> 'd') e
    where e ->> 'id' in (tests.uid('u-s09')::text, tests.uid('u-s10')::text, tests.uid('u-s11')::text, tests.uid('x-expelled')::text)), 0,
  'hidden, suspended, pending and expelled members are absent from the directory');
select ok(tests.throws_code('u-member', $$ select public.directory('c0a00000-0000-4000-8000-000000000002') $$, 'PT404', 'dbCore.errors.notFound'),
  'cross-chapter directory returns PT404');
select ok(tests.throws_code('u-parent', $$ select public.directory('c0a00000-0000-4000-8000-000000000001') $$, 'PT404', 'dbCore.errors.notFound'),
  'a parent sees no directory');
select ok(tests.throws_code('u-parent', $$ select public.chapter_get('c0a00000-0000-4000-8000-000000000001') $$, 'PT404', 'dbCore.errors.notFound'),
  'a parent sees no chapter details');
select is(tests.rows_as('u-parent', 'select count(*)::int as n from public.chapter_details'), '[{"n": 0}]'::jsonb, 'a parent reads no meeting details');

-- roster and staff visibility
select is(
  (select jsonb_array_length(tests.rows_as('u-treasurer', $$ select user_id from public.members where user_id in (tests.uid('u-s09'), tests.uid('u-s10'), tests.uid('u-s11')) $$))), 0,
  'a treasurer (roster only) sees none of the hidden, suspended and pending members directly');
select is(
  (select jsonb_agg(r ->> 'user_id' order by r ->> 'user_id') from jsonb_array_elements(tests.rows_as('u-officer', $$ select user_id from public.members where user_id in (tests.uid('u-s09'), tests.uid('u-s10'), tests.uid('u-s11')) $$)) r),
  (select jsonb_agg(tests.uid(k)::text order by tests.uid(k)::text) from unnest(array['u-s09', 'u-s10', 'u-s11']) k),
  'a secretary (member.access.manage) sees hidden, suspended and pending members of her chapter');
select is(
  (select count(distinct r ->> 'chapter_id')::int from jsonb_array_elements(tests.rows_as('u-officer', 'select chapter_id from public.members')) r), 1,
  'a chapter secretary sees members of her own chapter only');
select is(
  jsonb_array_length(tests.rows_as('u-national-officer', 'select user_id from public.members')), (select count(*)::int from public.members),
  'a national role sees members of every chapter through the row-policy branches');
select is(
  jsonb_array_length(tests.rows_as('x-ch2-chairman', $$ select user_id from public.members where chapter_id = 'c0a00000-0000-4000-8000-000000000001' $$)), 0,
  'the ch-2 chairman sees no ch-1 members');
select is(
  jsonb_array_length(tests.rows_as('u-s03', 'select user_id from public.members')),
  (select count(*)::int from public.members where chapter_id = 'c0a00000-0000-4000-8000-000000000001' and status = 'active' and show_in_directory),
  'a minor officer (roster) sees active, directory-listed members of her chapter only');

-- get_member and the audited private block
select is(tests.rows_as('u-officer', $$ select public.get_member(tests.uid('u-s03')) -> 'private' ->> 'birthDate' as b $$) -> 0 ->> 'b' is not null, true,
  'staff get_member returns the private block');
select is((select count(*)::int from public.audit_log where action = 'member.private_viewed' and subject_user_id = tests.uid('u-s03')), 1,
  'a staff read writes exactly one member.private_viewed row');
select tests.rows_as('u-officer', $$ select public.get_member(tests.uid('u-s03')) as m $$);
select is((select count(*)::int from public.audit_log where action = 'member.private_viewed' and subject_user_id = tests.uid('u-s03')), 2,
  'each staff read writes its own row');
select tests.rows_as('u-s03', $$ select public.get_member(tests.uid('u-s03')) as m $$);
select is((select count(*)::int from public.audit_log where action = 'member.private_viewed' and subject_user_id = tests.uid('u-s03')), 2,
  'reading your own profile writes no private_viewed row');
select ok(tests.throws_code('u-p03', $$ select public.get_member(tests.uid('u-s03')) $$, 'PT404', 'dbCore.errors.notFound'),
  'other-chapter staff cannot reach a minor''s profile');
select ok(tests.throws_code('x-ch2-chairman', $$ select public.get_member(tests.uid('u-s03')) $$, 'PT404', 'dbCore.errors.notFound'),
  'the ch-2 chairman cannot reach a ch-1 minor');
select ok(tests.throws_code('u-member', $$ select public.get_member(tests.uid('u-s03')) $$, 'PT404', 'dbCore.errors.notFound'),
  'an ordinary member cannot call get_member on someone else');
select is(tests.rows_as('u-treasurer', $$ select (public.get_member(tests.uid('u-s03')) -> 'private') = 'null'::jsonb as hidden $$) -> 0 ->> 'hidden', 'true',
  'a roster-only officer gets the member without the private block');

-- avatars: hidden members' avatars are withheld from plain members and shown to staff
update public.members set avatar_path = tests.uid('u-s09')::text || '/avatar/00000000-0000-4000-8000-000000000009.png' where user_id = tests.uid('u-s09');
select set_config('request.jwt.claim.sub', tests.uid('u-member')::text, true);
select is(internal.person_ref(tests.uid('u-s09')) ->> 'avatarUrl', null, 'person_ref withholds the avatar of a hidden member from a plain member');
select set_config('request.jwt.claim.sub', tests.uid('u-officer')::text, true);
select isnt(internal.person_ref(tests.uid('u-s09')) ->> 'avatarUrl', null, 'person_ref shows the avatar of a hidden member to chapter staff');

-- update_own_profile takes profile fields only (never contact data, status, chapter or type)
select ok(tests.throws_code('u-member', $$ select public.update_own_profile('{"email":"x@example.org"}') $$, 'PT422', 'dbCore.errors.invalidInput'), 'update_own_profile refuses an e-mail change');
select ok(tests.throws_code('u-member', $$ select public.update_own_profile('{"phone":"+359000000001"}') $$, 'PT422', 'dbCore.errors.invalidInput'), 'update_own_profile refuses a phone change');
select ok(tests.throws_code('u-member', $$ select public.update_own_profile('{"memberType":"advisor"}') $$, 'PT422', 'dbCore.errors.invalidInput'), 'update_own_profile refuses a member-type change');
select ok(tests.throws_code('u-member', $$ select public.update_own_profile('{"avatarUrl":"someone-else/avatar/x.png"}') $$, 'PT422', 'dbCore.errors.invalidInput'), 'update_own_profile refuses an avatar outside the own folder');
select is(tests.rows_as('u-member', $$ select public.update_own_profile('{"bio":"Hello","privacy":{"allowMessages":false}}') -> 'bio' as b $$) -> 0 ->> 'b', 'Hello', 'update_own_profile changes the bio and privacy');
select is((select allow_messages from public.members where user_id = tests.uid('u-member')), false, 'the privacy setting was stored');
select ok(tests.throws_code('x-locked-suspended', $$ select public.update_own_profile('{"bio":"Hello"}') $$, 'PT403', 'dbCore.errors.forbidden'), 'a locked member cannot edit a profile');

select * from finish();
rollback;
