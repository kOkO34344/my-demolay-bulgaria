-- Content storage: the private post-photos bucket. Members read the photos of posts they can see; editors
-- upload into the folder of a post they may edit; nothing for anon, archived posts or bad names.
begin;
select plan(18);
select tests.set_now('2026-06-01T00:00:00Z');

create function pg_temp.pid(n int) returns uuid language sql immutable as $$
  select ('a0' || lpad(n::text, 2, '0') || '0000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;

select is((select public from storage.buckets where id = 'post-photos'), false, 'the post-photos bucket is private');
select is((select file_size_limit from storage.buckets where id = 'post-photos'), 3145728::bigint, 'photos are limited to 3 MB');
select is((select allowed_mime_types from storage.buckets where id = 'post-photos'), array['image/jpeg', 'image/png', 'image/webp'], 'photos accept jpeg, png and webp only');

-- more fixtures: a ch-4 published photo, a draft photo, a leadership photo
insert into storage.objects (bucket_id, name, owner_id, metadata) values
  ('post-photos', pg_temp.pid(11)::text || '/f0f00000-0000-4000-8000-0000000000d1.jpg', tests.uid('u-admin')::text, '{"mimetype":"image/jpeg","size":1000}'),
  ('post-photos', pg_temp.pid(13)::text || '/f0f00000-0000-4000-8000-0000000000d2.jpg', tests.uid('u-officer')::text, '{"mimetype":"image/jpeg","size":1000}'),
  ('post-photos', pg_temp.pid(8)::text || '/f0f00000-0000-4000-8000-0000000000d3.jpg', tests.uid('u-s01')::text, '{"mimetype":"image/jpeg","size":1000}');
insert into public.post_photos (id, post_id, position, storage_path, mime_type, size_bytes, width, height, alt_en, alt_bg) values
  ('f0f00000-0000-4000-8000-0000000000d1', pg_temp.pid(11), 0, pg_temp.pid(11)::text || '/f0f00000-0000-4000-8000-0000000000d1.jpg', 'image/jpeg', 1000, 10, 10, 'a', 'б'),
  ('f0f00000-0000-4000-8000-0000000000d2', pg_temp.pid(13), 0, pg_temp.pid(13)::text || '/f0f00000-0000-4000-8000-0000000000d2.jpg', 'image/jpeg', 1000, 10, 10, 'a', 'б'),
  ('f0f00000-0000-4000-8000-0000000000d3', pg_temp.pid(8), 0, pg_temp.pid(8)::text || '/f0f00000-0000-4000-8000-0000000000d3.jpg', 'image/jpeg', 1000, 10, 10, 'a', 'б');

create function pg_temp.visible(p text) returns text language sql as $$
  select coalesce((select string_agg(substr(r ->> 'name', 3, 2)::int::text || ':' || split_part(r ->> 'name', '.', 2), ',' order by substr(r ->> 'name', 3, 2)::int, r ->> 'name')
    from jsonb_array_elements(tests.rows_as(p, 'select name from storage.objects where bucket_id = ''post-photos''')) r), '') $$;

select is(pg_temp.visible('u-member'), '4:jpg,4:png,7:webp', 'a ch-1 member reads the photos of published posts they can see, not ch-4, draft or leadership photos');
select is(pg_temp.visible('u-par1'), '4:jpg,4:png,7:webp', 'the linked parent reads the same');
select is(pg_temp.visible('x-ch2-chairman'), '4:jpg,4:png', 'another chapter does not reach a ch-1 minor''s photo');
select is(pg_temp.visible('u-officer'), '4:jpg,4:png,7:webp,8:jpg,13:jpg', 'a secretary also previews draft and leadership photos of their chapter, not ch-4');
select is(pg_temp.visible('u-admin'), '4:jpg,4:png,7:webp,8:jpg,11:jpg,13:jpg', 'an administrator reads every photo');
select is(pg_temp.visible('x-locked-suspended'), '', 'a locked account holding a role reads nothing');
select is(pg_temp.visible('anon'), '', 'anon cannot list the bucket');

-- writes
create function pg_temp.up(p text, n int, file text) returns text language sql as $$
  select format('insert into storage.objects (bucket_id, name, owner_id) values (''post-photos'', %L, %L)', pg_temp.pid(n)::text || '/' || file, tests.uid(p)::text) $$;
create temp table up_args as select pg_temp.pid(13)::text || '/f0f00000-0000-4000-8000-0000000000e1.png' as name, tests.uid('u-officer')::text as owner;
grant select on up_args to authenticated;
select tests.as_user('u-officer');
insert into storage.objects (bucket_id, name, owner_id) select 'post-photos', name, owner from up_args;
select tests.reset();
select is((select count(*)::int from storage.objects where name = pg_temp.pid(13)::text || '/f0f00000-0000-4000-8000-0000000000e1.png'), 1, 'a secretary uploads into their own draft folder');
select ok(tests.throws_code('u-officer', pg_temp.up('u-officer', 9, 'f0f00000-0000-4000-8000-0000000000e2.png'), '42501'), 'a secretary cannot upload into another chapter''s folder');
select ok(tests.throws_code('u-s12', pg_temp.up('u-s12', 17, 'f0f00000-0000-4000-8000-0000000000e3.png'), '42501'), 'nobody uploads into an archived post''s folder');
select ok(tests.throws_code('u-officer', pg_temp.up('u-officer', 13, 'photo.png'), '42501'), 'a name that is not <uuid>.<ext> is blocked');
select ok(tests.throws_code('u-officer', pg_temp.up('u-officer', 13, 'f0f00000-0000-4000-8000-0000000000e4.gif'), '42501'), 'a gif extension is blocked');
select ok(tests.throws_code('u-member', pg_temp.up('u-member', 13, 'f0f00000-0000-4000-8000-0000000000e5.jpg'), '42501'), 'an ordinary member cannot upload');
select ok(tests.throws_code('anon', format('insert into storage.objects (bucket_id, name) values (''post-photos'', %L)', pg_temp.pid(13)::text || '/f0f00000-0000-4000-8000-0000000000e6.jpg'), '42501'), 'anon cannot upload');
select ok(tests.throws_code('u-officer', 'insert into storage.objects (bucket_id, name, owner_id) values (''post-photos'', ''not-a-uuid/x.jpg'', null)', '42501'), 'a malformed path is refused without a cast error');

select * from finish();
rollback;
