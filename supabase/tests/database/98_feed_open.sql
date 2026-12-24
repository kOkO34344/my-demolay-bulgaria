-- M2i.6: the open feed. Active members, advisors, seniors and parents write posts for the own chapter and submit them
-- for approval; nothing else changes (only office holders publish, the Chairman and the national approvers approve).
-- Fictional subjects only; every call is rolled back with the transaction.
begin;
select plan(52);
select tests.set_now('2026-06-01T09:00:00Z');

create function pg_temp.inp(p_scope text, p_ids text, p_title text default 'Spring camp') returns text language sql as $$
  select jsonb_build_object(
    'translations', jsonb_build_object(
      'en', jsonb_build_object('title', p_title, 'summary', 'Short', 'body', 'Secret long body text'),
      'bg', jsonb_build_object('title', 'Пролетен лагер', 'summary', 'Кратко', 'body', 'Дълъг таен текст')),
    'audience', jsonb_build_object('scope', p_scope, 'chapterIds', p_ids::jsonb, 'visibility', 'all_members'),
    'pinned', false, 'attachments', '[]'::jsonb, 'relatedIds', '[]'::jsonb, 'photos', '[]'::jsonb, 'publicMirror', false)::text $$;
create function pg_temp.own(p_title text default 'Spring camp') returns text language sql as $$
  select pg_temp.inp('chapter', '["c0a00000-0000-4000-8000-000000000001"]', p_title) $$;
create function pg_temp.mk(p text, p_title text default 'Spring camp') returns text language sql as $$
  select tests.rows_as(p, format('select public.create_post(%L::jsonb) as r', pg_temp.own(p_title))) -> 0 -> 'r' ->> 'id' $$;
create function pg_temp.status_of(p_id text) returns text language sql as $$ select status from public.posts where id = p_id::uuid $$;
create function pg_temp.sees(p text, p_id text) returns boolean language sql as $$
  select jsonb_array_length(tests.rows_as(p, format('select id from public.posts where id = %L', p_id))) = 1 $$;
create function pg_temp.sub(p text, p_id text) returns text language sql as $$ select format('select public.%s(%L::uuid)', p, p_id) $$;

-- a plain advisor of ch-1 (the fixtures have none without an office)
update public.members set member_type = 'advisor' where user_id = tests.uid('u-s06');

-- ---- who writes: the four member types, own chapter -----------------------------------------------------------
create temp table p as
  select pg_temp.mk('x-senior') as senior, pg_temp.mk('u-par1') as parent, pg_temp.mk('u-member') as active, pg_temp.mk('u-s06') as advisor;
select is((select count(*)::int from p where senior is not null and parent is not null and active is not null and advisor is not null), 1, 'a senior, a parent, an active member and an advisor each create a post for the own chapter');
select is(pg_temp.status_of((select senior from p)) || '|' || pg_temp.status_of((select parent from p)) || '|' || pg_temp.status_of((select active from p)) || '|' || pg_temp.status_of((select advisor from p)),
  'draft|draft|draft|draft', 'every new post is a draft');
select is((select author_id from public.posts where id = (select parent from p)::uuid), tests.uid('u-par1'), 'the author is the parent');
select is((select chapter_id from public.posts where id = (select senior from p)::uuid), 'c0a00000-0000-4000-8000-000000000001'::uuid, 'the audience is the own chapter');

-- ---- edit the own draft ----------------------------------------------------------------------------------------
select is(tests.rows_as('x-senior', format('select public.update_post(%L::uuid, %L::jsonb) as r', (select senior from p), pg_temp.own('Spring camp, edited'))) -> 0 -> 'r' -> 'translations' -> 'en' ->> 'title', 'Spring camp, edited', 'a senior edits the own draft');
select is(tests.rows_as('u-par1', format('select public.update_post(%L::uuid, %L::jsonb) as r', (select parent from p), pg_temp.own('Spring camp, edited'))) -> 0 -> 'r' ->> 'status', 'draft', 'a parent edits the own draft');
select is(tests.rows_as('u-member', format('select public.update_post(%L::uuid, %L::jsonb) as r', (select active from p), pg_temp.own('Spring camp, edited'))) -> 0 -> 'r' ->> 'status', 'draft', 'an active member edits the own draft');

-- ---- another author's draft: not edited, not submitted, not seen -----------------------------------------------
select ok(tests.throws_code('u-member', format('select public.update_post(%L::uuid, %L::jsonb)', (select senior from p), pg_temp.own('Taken over')), 'PT404'), 'an active member cannot edit a senior''s draft (it is not even visible)');
select ok(tests.throws_code('u-par1', format('select public.update_post(%L::uuid, %L::jsonb)', (select active from p), pg_temp.own('Taken over')), 'PT404'), 'a parent cannot edit a member''s draft');
select ok(tests.throws_code('u-member', pg_temp.sub('submit_post', (select senior from p)), 'PT404'), 'an active member cannot submit a senior''s draft (it is not visible to them)');
select ok(tests.throws_code('x-senior', pg_temp.sub('submit_post', (select parent from p)), 'PT404'), 'a senior cannot submit a parent''s draft');
select is(pg_temp.sees('u-member', (select senior from p)) or pg_temp.sees('u-par1', (select active from p)) or pg_temp.sees('x-senior', (select parent from p)), false, 'a draft is visible to no other member or parent');
select is(pg_temp.sees('x-senior', (select senior from p)) and pg_temp.sees('u-par1', (select parent from p)), true, 'a draft is visible to its author');
select is(pg_temp.sees('u-s12', (select senior from p)) and pg_temp.sees('u-officer', (select senior from p)), true, 'and, as before, to the officers of the chapter (the Chairman, the Secretary)');
select is(pg_temp.sees('u-p01', (select senior from p)) or pg_temp.sees('x-ch2-chairman', (select senior from p)), false, 'and to nobody of another chapter');

-- ---- submit, and the reviewers hear about it ------------------------------------------------------------------
create temp table s as
  select tests.rows_as('x-senior', pg_temp.sub('submit_post', (select senior from p)) || ' as r') -> 0 -> 'r' ->> 'status' as senior,
         tests.rows_as('u-par1', pg_temp.sub('submit_post', (select parent from p)) || ' as r') -> 0 -> 'r' ->> 'status' as parent;
select is((select senior || '|' || parent from s), 'submitted|submitted', 'a senior and a parent submit the own drafts for approval');
select ok(tests.uid('u-s12') = any (internal.post_reviewers((select senior from p)::uuid)), 'the Chairman is among the reviewers of the senior''s post');
select ok(tests.uid('u-s12') = any (internal.post_reviewers((select parent from p)::uuid)), 'and of the parent''s post');
select is((select count(*)::int from public.notifications where user_id = tests.uid('u-s12') and category = 'approvals' and link ->> 'entityId' = (select parent from p)), 1, 'the Chairman got one approvals notification for the parent''s post');
select is((select count(*)::int from public.notifications where link ->> 'entityId' in ((select senior from p), (select parent from p)) and (title::text || body::text) ~ '(Secret long body|таен текст)'), 0, 'no notification carries the post text');
select is(pg_temp.sees('u-member', (select senior from p)) or pg_temp.sees('x-senior', (select parent from p)), false, 'a submitted post is still hidden from other members and parents');
select ok(tests.throws_code('x-senior', format('select public.update_post(%L::uuid, %L::jsonb)', (select senior from p), pg_temp.own('Edit while waiting')), 'PT403'), 'the author cannot edit a submitted post (it waits for approval)');
select is(tests.rows_as('x-senior', pg_temp.sub('withdraw_post', (select senior from p)) || ' as r') -> 0 -> 'r' ->> 'status', 'draft', 'the author withdraws it');
select is(tests.rows_as('x-senior', pg_temp.sub('submit_post', (select senior from p)) || ' as r') -> 0 -> 'r' ->> 'status', 'submitted', 'and submits it again');

-- ---- what the new authors still cannot do ---------------------------------------------------------------------
select ok(tests.throws_code('x-senior', pg_temp.sub('publish_post', (select senior from p)), 'PT403'), 'a senior cannot publish, not even the own post');
select ok(tests.throws_code('u-par1', pg_temp.sub('publish_post', (select parent from p)), 'PT403'), 'a parent cannot publish, not even the own post');
select ok(tests.throws_code('u-member', pg_temp.sub('publish_post', (select active from p)), 'PT403'), 'an active member cannot publish the own draft');
select ok(tests.throws_code('x-senior', format('select public.return_post(%L::uuid, %L)', (select parent from p), 'note'), 'PT404'), 'a senior cannot approve or return someone else''s post');
select ok(tests.throws_code('u-par1', pg_temp.sub('approve_post_public', (select parent from p)), 'PT403'), 'a parent cannot approve a public mirror');
select ok(tests.throws_code('u-par1', pg_temp.sub('archive_post', (select parent from p)), 'PT403'), 'a parent cannot archive the own post');
select ok(tests.throws_code('u-member', pg_temp.sub('archive_post', (select senior from p)), 'PT404'), 'an active member cannot archive someone else''s post');
select ok(tests.throws_code('x-senior', format('select public.create_post(%L::jsonb)', pg_temp.inp('national', '[]')), 'PT403'), 'a senior cannot create a national post');
select ok(tests.throws_code('u-par1', format('select public.create_post(%L::jsonb)', pg_temp.inp('national', '[]')), 'PT403'), 'a parent cannot create a national post');
select ok(tests.throws_code('x-senior', format('select public.create_post(%L::jsonb)', pg_temp.inp('chapter', '["c0a00000-0000-4000-8000-000000000002"]')), 'PT403'), 'a senior cannot create a post for another chapter');
select ok(tests.throws_code('u-par1', format('select public.create_post(%L::jsonb)', pg_temp.inp('chapter', '["c0a00000-0000-4000-8000-000000000002"]')), 'PT403'), 'a parent cannot create a post for another chapter');
select ok(tests.throws_code('u-member', format('select public.create_post(%L::jsonb)', pg_temp.inp('multi_chapter', '["c0a00000-0000-4000-8000-000000000001","c0a00000-0000-4000-8000-000000000002"]')), 'PT403'), 'an active member cannot address several chapters');
select ok(tests.throws_code('x-senior', format('select public.create_post(%L::jsonb)', jsonb_set(pg_temp.own()::jsonb, '{pinned}', 'true')), 'PT403'), 'a senior cannot pin a post');
select ok(tests.throws_code('x-senior', format('select public.update_post(%L::uuid, %L::jsonb)', (select senior from p), pg_temp.inp('chapter', '["c0a00000-0000-4000-8000-000000000002"]')), 'PT403') or
          tests.throws_code('x-senior', format('select public.update_post(%L::uuid, %L::jsonb)', (select senior from p), pg_temp.inp('national', '[]')), 'PT403'), 'a senior cannot move the own post to another audience');

-- ---- locked and anonymous callers -----------------------------------------------------------------------------
select ok(tests.throws_code('anon', format('select public.create_post(%L::jsonb)', pg_temp.own()), '42501'), 'anon cannot create a post');
select ok(tests.throws_code('u-s10', format('select public.create_post(%L::jsonb)', pg_temp.own()), 'PT403'), 'a suspended member cannot create a post');
select ok(tests.throws_code('u-s11', format('select public.create_post(%L::jsonb)', pg_temp.own()), 'PT403'), 'a pending member cannot create a post');

-- ---- the approval path is unchanged -----------------------------------------------------------------------------
select is(tests.rows_as('u-s12', format('select public.return_post(%L::uuid, %L) as r', (select parent from p), 'Please add a date') ) -> 0 -> 'r' ->> 'status', 'draft', 'the Chairman returns a post with a note');
select is(tests.rows_as('u-par1', format('select public.update_post(%L::uuid, %L::jsonb) as r', (select parent from p), pg_temp.own('Spring camp, with a date'))) -> 0 -> 'r' ->> 'status', 'draft', 'the author edits the returned post');
select is(tests.rows_as('u-par1', pg_temp.sub('submit_post', (select parent from p)) || ' as r') -> 0 -> 'r' ->> 'status', 'submitted', 'and submits it again');
select is(pg_temp.sees('u-member', (select senior from p)), false, 'before approval no other member sees it');
select is(tests.rows_as('u-s12', pg_temp.sub('publish_post', (select senior from p)) || ' as r') -> 0 -> 'r' ->> 'status', 'published', 'the Chairman approves and publishes the senior''s post');
select is(pg_temp.sees('u-member', (select senior from p)) and pg_temp.sees('u-par1', (select senior from p)), true, 'the published post is visible to the chapter by the existing read policy');
select is(pg_temp.sees('u-p01', (select senior from p)), false, 'and not to another chapter');

-- ---- leadership content stays hidden from the new authors ------------------------------------------------------
select is(pg_temp.sees('u-member', 'a0080000-0000-4000-8000-000000000008') or pg_temp.sees('x-senior', 'a0080000-0000-4000-8000-000000000008') or pg_temp.sees('u-par1', 'a0080000-0000-4000-8000-000000000008'), false, 'a leadership-only post stays hidden from members, seniors and parents');
select is((select count(*)::int from unnest(array['u-member', 'x-senior', 'u-par1', 'u-s06']) q
            where (tests.rows_as(q, $$ select app.is_leadership_for('chapter', array['c0a00000-0000-4000-8000-000000000001']::uuid[]) as l $$) -> 0 ->> 'l')::boolean), 0,
  'no member type counts as leadership for a chapter, and the secretary still does');
select is((tests.rows_as('u-officer', $$ select app.is_leadership_for('chapter', array['c0a00000-0000-4000-8000-000000000001']::uuid[]) as l $$) -> 0 ->> 'l'), 'true', 'a secretary is leadership (unchanged)');

-- ---- audit rows carry no post text -------------------------------------------------------------------------------
select is((select count(*)::int from public.audit_log where entity_id in ((select senior from p), (select parent from p)) and (summary::text || metadata::text) ~ '(Secret long body|таен текст)'), 0, 'no audit row carries the post body');

select * from finish();
rollback;
