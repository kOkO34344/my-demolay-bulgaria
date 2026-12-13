-- Avatars: a private bucket written only into the caller's own folder and read through
-- app.avatar_can_read. A linked parent, another chapter's member, a locked user holding a still-valid
-- JWT and anon cannot select, list or sign a ch-1 member's avatar; hidden members' avatars are
-- visible to their chapter staff only.
begin;
select plan(24);

select is((select public from storage.buckets where id = 'avatars'), false, 'the avatars bucket is private');
select is((select file_size_limit from storage.buckets where id = 'avatars'), 2097152::bigint, 'avatars are limited to 2 MB');
select is((select allowed_mime_types from storage.buckets where id = 'avatars'), array['image/jpeg', 'image/png', 'image/webp'], 'avatars accept jpeg, png and webp only');

-- owner-created objects (fixtures): a visible ch-1 member, a hidden ch-1 member, a ch-2 member
insert into storage.objects (bucket_id, name, owner_id) values
  ('avatars', tests.uid('u-s03')::text || '/avatar/00000000-0000-4000-8000-000000000003.png', tests.uid('u-s03')::text),
  ('avatars', tests.uid('u-s09')::text || '/avatar/00000000-0000-4000-8000-000000000009.png', tests.uid('u-s09')::text),
  ('avatars', tests.uid('u-p01')::text || '/avatar/00000000-0000-4000-8000-000000000101.png', tests.uid('u-p01')::text);

create function pg_temp.visible(p text) returns text language sql as $$
  select coalesce((select string_agg(split_part(r ->> 'name', '/', 3), ',' order by split_part(r ->> 'name', '/', 3))
    from jsonb_array_elements(tests.rows_as(p, 'select name from storage.objects where bucket_id = ''avatars''')) r), '')
$$;
create function pg_temp.key(p text) returns text language sql as $$ select tests.uid(p)::text $$;

-- reads
select is(pg_temp.visible('u-s03'), '00000000-0000-4000-8000-000000000003.png', 'the owner reads their own avatar and nothing else');
select is(pg_temp.visible('u-member'), '00000000-0000-4000-8000-000000000003.png', 'a plain ch-1 member lists only the visible ch-1 avatar');
select is(pg_temp.visible('u-officer'), '00000000-0000-4000-8000-000000000003.png,00000000-0000-4000-8000-000000000009.png', 'a ch-1 secretary also reads a hidden member''s avatar');
select is(pg_temp.visible('u-par1'), '', 'a parent linked to the member cannot read the avatar');
select is(pg_temp.visible('u-parent'), '', 'a parent cannot read any avatar');
select is(pg_temp.visible('u-p02'), '00000000-0000-4000-8000-000000000101.png', 'a ch-2 member reads only ch-2 avatars');
select is(pg_temp.visible('x-ch2-chairman'), '00000000-0000-4000-8000-000000000101.png', 'the ch-2 chairman reads no ch-1 avatar');
select is(pg_temp.visible('x-locked-suspended'), '', 'a suspended user holding a role reads nothing');
select is(pg_temp.visible('x-locked-pending'), '', 'a pending user reads nothing');
select is(pg_temp.visible('x-locked-expelled'), '', 'an expelled user reads nothing');
select is(pg_temp.visible('anon'), '', 'anon reads nothing');
select is(pg_temp.visible('u-national-officer'), '00000000-0000-4000-8000-000000000003.png,00000000-0000-4000-8000-000000000101.png', 'a national coordinator reads visible avatars of every chapter but not hidden ones');

-- the helper itself, as the policy calls it
select is(tests.rows_as('u-member', format('select app.avatar_can_read(%L) as v', pg_temp.key('u-s09') || '/avatar/x.png')) -> 0 ->> 'v', 'false', 'avatar_can_read refuses a hidden member to a plain member');
select is(tests.rows_as('u-officer', format('select app.avatar_can_read(%L) as v', pg_temp.key('u-s09') || '/avatar/x.png')) -> 0 ->> 'v', 'true', 'avatar_can_read allows a hidden member to chapter staff');
select is(tests.rows_as('u-member', 'select app.avatar_can_read(''not-a-uuid/avatar/x.png'') as v') -> 0 ->> 'v', 'false', 'avatar_can_read refuses a malformed path');

-- writes: own folder only, only while active
select tests.as_user('u-member');
insert into storage.objects (bucket_id, name, owner_id) values ('avatars', tests.uid('u-member')::text || '/avatar/00000000-0000-4000-8000-0000000000a1.png', tests.uid('u-member')::text);
select tests.reset();
select is((select count(*)::int from storage.objects where name like tests.uid('u-member')::text || '/%'), 1, 'a member writes into their own folder');
select ok(tests.throws_code('u-member', format('insert into storage.objects (bucket_id, name, owner_id) values (''avatars'', %L, %L)', pg_temp.key('u-s03') || '/avatar/x.png', pg_temp.key('u-member')), '42501'), 'a member cannot write into another folder');
select ok(tests.throws_code('u-member', format('insert into storage.objects (bucket_id, name, owner_id) values (''avatars'', %L, %L)', pg_temp.key('u-member') || '/other/x.png', pg_temp.key('u-member')), '42501'), 'only the avatar subfolder is writable');
select ok(tests.throws_code('x-locked-suspended', format('insert into storage.objects (bucket_id, name, owner_id) values (''avatars'', %L, %L)', pg_temp.key('x-locked-suspended') || '/avatar/x.png', pg_temp.key('x-locked-suspended')), '42501'), 'a locked user cannot write');
select ok(tests.throws_code('anon', format('insert into storage.objects (bucket_id, name, owner_id) values (''avatars'', %L, null)', pg_temp.key('u-member') || '/avatar/x.png'), '42501'), 'anon cannot write');
select tests.as_user('u-s03');
update storage.objects set name = name || 'x' where name like tests.uid('u-member')::text || '/%';
select tests.reset();
select is((select count(*)::int from storage.objects where name = tests.uid('u-member')::text || '/avatar/00000000-0000-4000-8000-0000000000a1.png'), 1, 'a member cannot update another member''s object (direct deletes are blocked by Storage itself)');
select * from finish();
rollback;
