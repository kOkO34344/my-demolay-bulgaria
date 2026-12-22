-- Chapters: create/update privileges, slug conflict, no delete grant, public_chapters exact columns.
begin;
select plan(26);

-- grants: read-only for authenticated, nothing but the public view for anon
select is(has_table_privilege('authenticated', 'public.chapters', 'select'), true, 'authenticated reads chapters');
select is(has_table_privilege('authenticated', 'public.chapters', 'insert') or has_table_privilege('authenticated', 'public.chapters', 'update')
          or has_table_privilege('authenticated', 'public.chapters', 'delete'), false, 'authenticated has no write grant on chapters');
select is(has_table_privilege('authenticated', 'public.chapter_details', 'insert') or has_table_privilege('authenticated', 'public.chapter_details', 'update')
          or has_table_privilege('authenticated', 'public.chapter_details', 'delete'), false, 'authenticated has no write grant on chapter_details');
select is(has_table_privilege('anon', 'public.chapters', 'select'), false, 'anon cannot read chapters directly');
select is(has_table_privilege('anon', 'public.public_chapters', 'select'), true, 'anon reads public_chapters');

-- public_chapters: exact columns, active chapters only
select is(
  (select array_agg(column_name::text order by column_name) from information_schema.columns where table_schema = 'public' and table_name = 'public_chapters'),
  array['city_bg', 'city_en', 'description_bg', 'description_en', 'founded_at', 'id', 'image_path', 'name_bg', 'name_en', 'slug'],
  'public_chapters exposes exactly the public columns');
select is((select count(*)::int from public.public_chapters), (select count(*)::int from public.chapters where status = 'active' and kind = 'chapter'), 'public_chapters lists the active chapters (not the hidden national placeholders)');

-- a chapter can never be hard-deleted, not even by the owner
select throws_ok($$ delete from public.chapters where slug = 'sveta-sofia' $$, null, null, 'chapters cannot be deleted');
select throws_ok($$ delete from public.chapter_details where chapter_id = 'c0a00000-0000-4000-8000-000000000001' $$, null, null, 'chapter_details cannot be deleted');

-- create_chapter: national roles only, audited, slug conflict
create temp table chapter_input as
select jsonb_build_object(
  'slug', 'test-chapter', 'name', internal.loc('Test Chapter', 'Тестова обител'), 'city', internal.loc('Ruse', 'Русе'),
  'description', internal.loc('', ''), 'foundedAt', null,
  'meeting', jsonb_build_object('schedule', internal.loc('Weekly', 'Седмично'), 'venue', internal.loc('Hall', 'Зала'),
                                'address', internal.loc('', ''), 'notes', null),
  'status', 'active', 'imageUrl', null) as j;
grant select on chapter_input to authenticated;

select ok(tests.throws_code('u-member', $$ select public.create_chapter((select j from chapter_input)) $$, 'PT403'), 'a member cannot create a chapter');
select ok(tests.throws_code('u-advisor', $$ select public.create_chapter((select j from chapter_input)) $$, 'PT403'), 'a chapter chairman cannot create a chapter');
select ok(tests.throws_code('anon', $$ select public.create_chapter((select j from chapter_input)) $$, '42501'), 'anon cannot create a chapter');
select is(tests.rows_as('x-nat-officer', $$ select public.create_chapter((select j from chapter_input)) -> 'slug' as s $$) -> 0 ->> 's', 'test-chapter', 'a national secretary creates a chapter');
select is((select count(*)::int from public.audit_log where action = 'chapter.created'), 1, 'creating a chapter writes one chapter.created row');
select ok(tests.throws_code('x-nat-officer', $$ select public.create_chapter((select j from chapter_input)) $$, 'PT409', 'dbCore.errors.slugTaken'), 'a duplicate slug is a conflict');
select ok(tests.throws_code('x-nat-officer', $$ select public.create_chapter(jsonb_set((select j from chapter_input), '{slug}', '"Bad Slug"')) $$, 'PT422'), 'an invalid slug is a validation error');

-- update_chapter: the chapter's chairman in the chapter, not in another one
select ok(tests.throws_code('x-ch2-chairman', $$ select public.update_chapter('c0a00000-0000-4000-8000-000000000001', (select j from chapter_input)) $$, 'PT403'), 'the ch-2 chairman cannot update ch-1');
select is(tests.rows_as('u-advisor', $$ select public.update_chapter('c0a00000-0000-4000-8000-000000000001', jsonb_set(jsonb_set((select j from chapter_input), '{slug}', '"sveta-sofia"'), '{city}', '{"en":"Sofia","bg":"София"}')) -> 'slug' as s $$) -> 0 ->> 's',
  'sveta-sofia', 'the ch-1 chairman updates ch-1');
select is((select count(*)::int from public.audit_log where action = 'chapter.updated'), 1, 'updating a chapter writes one chapter.updated row');
select ok(tests.rows_as('u-advisor', $$ select public.update_chapter('c0a00000-0000-4000-8000-000000000001', jsonb_set((select j from chapter_input), '{slug}', '"sveta-sofia"'), '00000000-0000-4000-8000-0000000000a1') as r $$) is not null, 'update with a request id succeeds');
select ok(tests.rows_as('u-advisor', $$ select public.update_chapter('c0a00000-0000-4000-8000-000000000001', jsonb_set((select j from chapter_input), '{slug}', '"sveta-sofia"'), '00000000-0000-4000-8000-0000000000a1') as r $$) is not null, 'update with a request id succeeds');
select is((select count(*)::int from public.audit_log where request_id = '00000000-0000-4000-8000-0000000000a1'), 1, 'a replayed request id writes no second audit row');
select ok(tests.throws_code('u-member', $$ select public.update_chapter('00000000-0000-4000-8000-0000000000ff', (select j from chapter_input)) $$, 'PT404'), 'an unknown chapter is PT404');
select is(tests.rows_as('u-member', $$ select count(*)::int as n from public.chapters $$) -> 0 ->> 'n', (select count(*)::text from public.chapters), 'every member reads every chapter name');
select is(tests.rows_as('u-parent', $$ select count(*)::int as n from public.chapter_details $$) -> 0 ->> 'n', '0', 'a parent reads no meeting details');
select is(jsonb_array_length(tests.rows_as('u-member', $$ select chapter_id from public.chapter_details $$)), 1, 'a member reads the meeting details of their own chapter only');

select * from finish();
rollback;
