-- Content visibility: who sees which posts (the RLS set), per persona, with the clock fixed at
-- 2026-06-01. Locked accounts that hold roles see nothing; minors' photos stay inside their audience;
-- reads are private; a hidden member's name stays on a byline but the avatar path does not.
begin;
select plan(48);
select tests.set_now('2026-06-01T00:00:00Z');

create function pg_temp.pid(n int) returns uuid language sql immutable as $$
  select ('a0' || lpad(n::text, 2, '0') || '0000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
-- post numbers (the fixture number is part of the id) visible to a persona, sorted
create function pg_temp.nums(p text) returns text language sql as $$
  select coalesce(string_agg((substr(r ->> 'id', 3, 2))::int::text, ',' order by (substr(r ->> 'id', 3, 2))::int), '')
    from jsonb_array_elements(tests.rows_as(p, 'select id from public.posts')) r $$;

-- fixture numbers: 1 national pinned, 2 national leadership, 3 multi ch-1+ch-2, 4 europe, 5 ch-1 pinned,
-- 6 ch-1 food drive, 7 ch-1 hike, 8 ch-1 leadership, 9 ch-2, 10 ch-3, 11 ch-4, 12/13/19 ch-1 drafts,
-- 14/15 ch-1 submissions, 16 national submission, 17 ch-1 archived, 18 national archived

-- ordinary members, parents, seniors: published posts for all members only --------------------------
select is(pg_temp.nums('u-member'), '1,3,4,5,6,7', 'an ordinary ch-1 member sees published all-members posts of their chapter and the organisation');
select is(pg_temp.nums('u-s08'), '1,3,4,5,6,7', 'an ordinary minor sees the same: no leadership, drafts or other chapters');
select is(pg_temp.nums('u-par1'), '1,3,4,5,6,7', 'the linked parent sees published posts only');
select is(pg_temp.nums('x-parent-unlinked'), '1,3,4,5,6,7', 'an unlinked parent sees published posts only');
select is(pg_temp.nums('x-senior'), '1,3,4,5,6,7', 'a senior sees published all-members posts');
select is(pg_temp.nums('u-treasurer'), '1,3,4,5,6,7', 'a treasurer holds no post permission: no drafts, no leadership posts');
-- chapter leadership ------------------------------------------------------------------------------
select is(pg_temp.nums('u-officer'), '1,2,3,4,5,6,7,8,12,13,14,15,17,19', 'a ch-1 secretary sees leadership posts and the ch-1 workflow, not ch-2 or national drafts');
select is(pg_temp.nums('u-s01'), '1,2,3,4,5,6,7,8,12,13,14,15,17,19', 'the ch-1 Master Councilor sees the same');
select is(pg_temp.nums('u-s03'), '1,2,3,4,5,6,7,8,12,13,14,15,17,19', 'the ch-1 Junior Councilor (a minor) sees the ch-1 workflow');
select is(pg_temp.nums('u-s12'), '1,2,3,4,5,6,7,8,12,13,14,15,17,19', 'the ch-1 chairman sees the ch-1 workflow');
select is(pg_temp.nums('u-advisor'), '1,2,3,4,5,6,7,8,12,13,14,15,17,19', 'the demo chairman sees the ch-1 workflow');
select is(pg_temp.nums('u-p01'), '1,2,3,4,9', 'a ch-2 Master Councilor sees ch-2, the multi-chapter post that addresses ch-2 and national posts, nothing of ch-1');
select is(pg_temp.nums('x-ch2-chairman'), '1,2,3,4,9', 'the ch-2 chairman sees nothing of the ch-1 drafts or leadership posts');
select is(pg_temp.nums('x-multi'), '1,2,3,4,5,6,7,8,12,13,14,15,17,19', 'a ch-1 secretary who is also a ch-2 treasurer sees the ch-1 posts and the multi-chapter post (a treasurer holds no feed.read)');
-- national ----------------------------------------------------------------------------------------
select is(pg_temp.nums('u-national-officer'), '1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19', 'a national coordinator sees everything');
select is(pg_temp.nums('u-admin'), '1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19', 'a system administrator sees everything');
select is(pg_temp.nums('x-nat-officer'), '1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19', 'a national secretary sees everything');
-- locked and inactive accounts, even those holding roles --------------------------------------------
select is(pg_temp.nums('u-s10'), '', 'a suspended member sees nothing');
select is(pg_temp.nums('u-s11'), '', 'a pending member sees nothing');
select is(pg_temp.nums('x-expelled'), '', 'an expelled member sees nothing');
select is(pg_temp.nums('x-locked-pending'), '', 'a pending secretary sees nothing');
select is(pg_temp.nums('x-locked-suspended'), '', 'a suspended secretary sees nothing, not even their own drafts');
select is(pg_temp.nums('x-locked-expelled'), '', 'an expelled secretary sees nothing');
select ok(tests.throws_code('x-locked-suspended', $$ select public.list_posts() $$, 'PT403'), 'a suspended secretary cannot list posts');
select ok(tests.throws_code('x-locked-pending', $$ select public.get_post('a0050000-0000-4000-8000-000000000005'::uuid) $$, 'PT403'), 'a pending secretary cannot get a post');
select ok(tests.throws_code('u-s11', $$ select public.mark_post_read('a0050000-0000-4000-8000-000000000005'::uuid) $$, 'PT403'), 'a pending member cannot mark a post read');

-- masking: an invisible post is PT404, never PT403 ---------------------------------------------------
select ok(tests.throws_code('x-ch2-chairman', $$ select public.get_post('a0130000-0000-4000-8000-000000000013'::uuid) $$, 'PT404', 'dbCore.errors.notFound'), 'the ch-2 chairman gets PT404 on a ch-1 draft');
select ok(tests.throws_code('u-member', $$ select public.get_post('a0120000-0000-4000-8000-000000000012'::uuid) $$, 'PT404'), 'an ordinary member gets PT404 on a draft');
select ok(tests.throws_code('u-member', $$ select public.get_post('a0080000-0000-4000-8000-000000000008'::uuid) $$, 'PT404'), 'an ordinary member gets PT404 on a leadership post');
select ok(tests.throws_code('u-p01', $$ select public.get_post('a0060000-0000-4000-8000-000000000006'::uuid) $$, 'PT404'), 'a ch-2 member gets PT404 on a ch-1 post');
select ok(tests.throws_code('u-par1', $$ select public.publish_post('a0190000-0000-4000-8000-000000000019'::uuid) $$, 'PT404'), 'a parent gets PT404 (not PT403) when acting on an invisible draft');
select ok(tests.throws_code('u-member', $$ select public.create_post('{"translations":{"en":{"title":"x"}},"audience":{"scope":"national","chapterIds":[],"visibility":"all_members"}}'::jsonb) $$, 'PT403'), 'an ordinary member cannot create a national post (M2i.6: only for the own chapter)');
select ok(tests.throws_code('u-par1', $$ select public.create_post('{"translations":{"en":{"title":"x"}},"audience":{"scope":"national","chapterIds":[],"visibility":"all_members"}}'::jsonb) $$, 'PT403'), 'the linked parent cannot create a national post (M2i.6: only for the own chapter)');

-- child tables follow the parent -----------------------------------------------------------------------
select is(jsonb_array_length(tests.rows_as('u-member', 'select post_id from public.post_translations')), 12, 'a member reads the translations of the six posts they can read');
select is(jsonb_array_length(tests.rows_as('u-member', 'select id from public.post_photos')), 3, 'a ch-1 member reads the photos of the Europe post and the ch-1 hike');
select is(jsonb_array_length(tests.rows_as('u-p01', 'select id from public.post_photos')), 2, 'a ch-2 member reads only the photos of the Europe post, not the ch-1 minor''s hike photo');
select is(jsonb_array_length(tests.rows_as('x-ch2-chairman', format('select id from public.post_photos where post_id = %L', pg_temp.pid(7)))), 0, 'the ch-2 chairman cannot reach the hike photo');
select is(jsonb_array_length(tests.rows_as('u-member', 'select id from public.post_attachments')), 2, 'a member reads the attachment metadata of the national post');
select is(jsonb_array_length(tests.rows_as('u-member', 'select related_post_id from public.post_related')), 3, 'related links follow their parent post (ids only; get_related_posts filters the targets)');
select is(jsonb_array_length(tests.rows_as('u-p01', 'select related_post_id from public.post_related')), 0, 'a ch-2 member reads no related links of ch-1 posts');
select is(jsonb_array_length(tests.rows_as('u-officer', 'select related_post_id from public.post_related')), 3, 'a secretary reads the related links of the ch-1 posts');

-- reads are private ---------------------------------------------------------------------------------------
select is(jsonb_array_length(tests.rows_as('u-member', 'select post_id from public.post_reads')), 1, 'a member sees only their own reads');
select is(jsonb_array_length(tests.rows_as('u-admin', 'select post_id from public.post_reads')), 0, 'a system administrator sees nobody''s reads');
select is(jsonb_array_length(tests.rows_as('u-s12', 'select post_id from public.post_reads')), 0, 'a chairman does not see who read a post');
select is(jsonb_array_length(tests.rows_as('x-locked-suspended', 'select post_id from public.post_reads')), 0, 'a locked account sees no reads');

-- hidden member byline ------------------------------------------------------------------------------------------
update public.members set avatar_path = tests.uid('u-s09')::text || '/avatar/00000000-0000-4000-8000-000000000009.png' where user_id = tests.uid('u-s09');
update public.posts set author_id = tests.uid('u-s09') where id = pg_temp.pid(5);
select is((tests.rows_as('u-member', format('select public.get_post(%L) -> ''author'' as a', 'a0050000-0000-4000-8000-000000000005'::uuid)) -> 0 -> 'a' ->> 'avatarUrl'), null,
  'a hidden member''s avatar path is null for an ordinary member');
select is((tests.rows_as('u-member', format('select public.get_post(%L) -> ''author'' -> ''displayName'' ->> ''en'' as a', 'a0050000-0000-4000-8000-000000000005'::uuid)) -> 0 ->> 'a'), 'Radoslav Petkov',
  'the hidden member''s name stays on the byline');
select is((tests.rows_as('u-officer', format('select public.get_post(%L) -> ''author'' ->> ''avatarUrl'' as a', 'a0050000-0000-4000-8000-000000000005'::uuid)) -> 0 ->> 'a'),
  tests.uid('u-s09')::text || '/avatar/00000000-0000-4000-8000-000000000009.png', 'the ch-1 secretary sees the avatar path of a hidden member');

select * from finish();
rollback;
