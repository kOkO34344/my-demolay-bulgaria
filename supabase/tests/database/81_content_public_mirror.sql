-- Content public mirror: who signs a post off for the public news page, what anon sees, what edits clear
-- the sign-off (finding C2), and what a non-manager learns about the state. Clock fixed at 2026-06-01.
begin;
select plan(25);
select tests.set_now('2026-06-01T00:00:00Z');

create function pg_temp.pid(n int) returns uuid language sql immutable as $$
  select ('a0' || lpad(n::text, 2, '0') || '0000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.input(p_mirror boolean, p_title text default 'Camp fire evening') returns text language sql as $$
  select jsonb_build_object(
    'translations', jsonb_build_object(
      'en', jsonb_build_object('title', p_title, 'summary', 'Short', 'body', 'Long text'),
      'bg', jsonb_build_object('title', 'Вечер край огъня', 'summary', 'Кратко', 'body', 'Дълъг текст')),
    'audience', jsonb_build_object('scope', 'chapter', 'chapterIds', '["c0a00000-0000-4000-8000-000000000001"]'::jsonb, 'visibility', 'all_members'),
    'pinned', false, 'attachments', '[]'::jsonb, 'relatedIds', '[]'::jsonb, 'photos', '[]'::jsonb, 'publicMirror', p_mirror)::text $$;
create function pg_temp.anon_ids() returns text language plpgsql as $$
declare v text;
begin
  perform tests.as_anon();
  select coalesce(string_agg(substr(id::text, 3, 2)::int::text, ',' order by substr(id::text, 3, 2)::int), '') into v from public.public_posts;
  perform tests.reset();
  return v;
end $$;
create function pg_temp.state(p text, n int) returns text language sql as $$
  select tests.rows_as(p, format('select public.get_post(%L) ->> ''publicState'' as s', pg_temp.pid(n))) -> 0 ->> 's' $$;

-- the fixture: post 6 (adult author, signed off) is the only mirrored post -----------------------------------
select is(pg_temp.anon_ids(), '6', 'anon sees only the signed-off, all-members post');
select is((select count(*)::int from public.public_posts where public_slug ~ '^food-drive-[0-9a-f]{6}$'), 1, 'the slug is the English title plus 6 hex digits of the id');
select is((select array_agg(column_name::text order by column_name) from information_schema.columns where table_schema = 'public' and table_name = 'public_posts'),
  array['audience_scope', 'body_bg', 'body_en', 'chapter_id', 'id', 'public_slug', 'published_at', 'signed_off_at', 'summary_bg', 'summary_en', 'title_bg', 'title_en', 'updated_at'],
  'public_posts exposes exactly the whitelisted columns');
select is(pg_temp.state('u-member', 6), 'approved', 'a plain member sees approved for a mirrored post');
select is(pg_temp.state('u-member', 7), 'off', 'a plain member never sees awaiting_adult (it would reveal a minor author)');
select is(pg_temp.state('u-s12', 7), 'awaiting_adult', 'a manager sees awaiting_adult');
select is(pg_temp.state('u-member', 5), 'off', 'a post that is not mirrored is off');

-- publishing: the adult approver signs an adult author's post off at once -------------------------------------
select tests.rows_as('u-officer', format('select public.create_post(%L::jsonb) as r', pg_temp.input(true)));
create temp table adult_post as select id from public.posts where author_id = tests.uid('u-officer') and public_requested and status = 'draft';
select tests.rows_as('u-s12', format('select public.publish_post(%L) as r', (select id from adult_post)));
select is((select public_approved_by from public.posts where id = (select id from adult_post)), tests.uid('u-s12'), 'an adult approver publishing an adult author''s post signs it off');
select ok((select public_slug is not null from public.posts where id = (select id from adult_post)), 'the slug is assigned on first approval');
select ok(exists (select 1 from public.public_posts where id = (select id from adult_post)), 'the post appears in public_posts');

-- a minor author's post published by an MC without post.approve waits for an adult ----------------------------
select tests.rows_as('u-s03', format('select public.create_post(%L::jsonb) as r', pg_temp.input(true, 'Minor hike report')));
create temp table minor_post as select id from public.posts where author_id = tests.uid('u-s03') and public_requested and status = 'draft';
select tests.rows_as('u-s01', format('select public.publish_post(%L) as r', (select id from minor_post)));
select is((select status from public.posts where id = (select id from minor_post)), 'published', 'the Master Councilor publishes the minor''s post');
select is((select public_approved_by from public.posts where id = (select id from minor_post)), null, 'without post.approve the mirror awaits an adult');
select ok(not exists (select 1 from public.public_posts where id = (select id from minor_post)), 'a post awaiting an adult is absent from public_posts');

-- approve_post_public -------------------------------------------------------------------------------------------------
select ok(tests.throws_code('u-officer', format('select public.approve_post_public(%L)', (select id from minor_post)), 'PT403'), 'a secretary (adult, no post.approve) cannot sign off');
select ok(tests.throws_code('u-s03', format('select public.approve_post_public(%L)', (select id from minor_post)), 'PT403'), 'a minor cannot sign off');
select is(internal.is_adult(tests.uid('u-s12'), '1991-06-01T00:00:00Z'), false, 'an approver who is 17 on the shifted clock is not an adult');
select is(internal.is_adult(tests.uid('u-s12')), true, 'an adult on the fixed clock is an adult');
update public.member_private set birth_date = null where user_id = tests.uid('u-s11');
select is(internal.is_adult(tests.uid('u-s11')), false, 'a null birth date is not an adult');
select is(tests.rows_as('u-s12', format('select public.approve_post_public(%L) ->> ''publicState'' as s', (select id from minor_post))) -> 0 ->> 's', 'approved', 'the chairman signs the post off');
select ok(exists (select 1 from public.public_posts where id = (select id from minor_post)), 'the signed-off post appears in public_posts');
select ok(tests.throws_code('u-s12', format('select public.approve_post_public(%L)', (select id from minor_post)), 'PT403'), 'a second approval fails');

-- edits ------------------------------------------------------------------------------------------------------------------
select is(tests.rows_as('u-s12', format('select public.set_post_translation(%L, ''en'', ''Food drive (renamed)'', ''Short'', ''Long text'') as r', pg_temp.pid(6))) -> 0 -> 'r' ->> 'publicState', 'awaiting_adult', 'a translation edit through the RPC clears the sign-off (C2)');
select ok(not exists (select 1 from public.public_posts where id = pg_temp.pid(6)), 'the edited post leaves public_posts until an adult signs it again');
insert into storage.objects (bucket_id, name, owner_id, metadata) values
  ('post-photos', (select id from minor_post)::text || '/f0f00000-0000-4000-8000-0000000000c1.jpg', tests.uid('u-s12')::text, '{"mimetype":"image/jpeg","size":1000}');
select tests.rows_as('u-s12', format('select public.update_post(%L, %L::jsonb) as r', (select id from minor_post),
  (pg_temp.input(true, 'Minor hike report')::jsonb || jsonb_build_object('photos', jsonb_build_array(jsonb_build_object(
    'id', 'f0f00000-0000-4000-8000-0000000000c1', 'storagePath', (select id from minor_post)::text || '/f0f00000-0000-4000-8000-0000000000c1.jpg',
    'width', 10, 'height', 10, 'alt', jsonb_build_object('en', 'a', 'bg', 'б')))))::text));
select is((select public_approved_by from public.posts where id = (select id from minor_post)), tests.uid('u-s12'), 'a photo-only edit keeps the sign-off');
select tests.rows_as('u-s12', format('select public.archive_post(%L) as r', (select id from minor_post)));
select ok(not exists (select 1 from public.public_posts where id = (select id from minor_post)), 'archiving removes the post from public_posts at once');

select * from finish();
rollback;
