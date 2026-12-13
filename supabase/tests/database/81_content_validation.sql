-- Content validation: limits, draft versus ready rules, the field-error keys (same paths as the zod
-- schemas), photo rules, and the table CHECKs that block a bypass. Clock fixed at 2026-06-01.
begin;
select plan(28);
select tests.set_now('2026-06-01T00:00:00Z');

create function pg_temp.pid(n int) returns uuid language sql immutable as $$
  select ('a0' || lpad(n::text, 2, '0') || '0000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.base() returns jsonb language sql as $$
  select jsonb_build_object(
    'translations', jsonb_build_object(
      'en', jsonb_build_object('title', 'Spring camp', 'summary', 'Short', 'body', 'Long text'),
      'bg', jsonb_build_object('title', 'Пролетен лагер', 'summary', 'Кратко', 'body', 'Дълъг текст')),
    'audience', jsonb_build_object('scope', 'chapter', 'chapterIds', '["c0a00000-0000-4000-8000-000000000001"]'::jsonb, 'visibility', 'all_members'),
    'pinned', false, 'attachments', '[]'::jsonb, 'relatedIds', '[]'::jsonb, 'photos', '[]'::jsonb, 'publicMirror', false) $$;
-- the field map of a PT422 (or the SQLSTATE when something else is raised), as the persona
create function pg_temp.fields(p text, q text) returns text language plpgsql as $$
declare
  v_state text;
  v_detail text;
begin
  begin
    perform tests.as_persona(p);
    execute q;
    raise exception 'rolled back' using errcode = 'XXOK0';
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_detail = pg_exception_detail;
  end;
  perform tests.reset();
  return case when v_state = 'PT422' then v_detail else v_state end;
end $$;
create function pg_temp.create_q(j jsonb) returns text language sql as $$
  select format('select public.create_post(%L::jsonb)', j::text) $$;
create function pg_temp.has(p text, q text, k text) returns boolean language sql as $$
  select coalesce((pg_temp.fields(p, q))::jsonb ? k, false) $$;

-- limits (draft rules) -------------------------------------------------------------------------------------
select ok(pg_temp.has('u-officer', pg_temp.create_q(jsonb_set(pg_temp.base(), '{translations,en,title}', to_jsonb(repeat('x', 161)))), 'translations.en.title'), 'a title over 160 characters fails on translations.en.title');
select ok(pg_temp.has('u-officer', pg_temp.create_q(jsonb_set(pg_temp.base(), '{translations,bg,summary}', to_jsonb(repeat('x', 301)))), 'translations.bg.summary'), 'a summary over 300 characters fails');
select ok(pg_temp.has('u-officer', pg_temp.create_q(jsonb_set(pg_temp.base(), '{translations,bg,body}', to_jsonb(repeat('x', 20001)))), 'translations.bg.body'), 'a body over 20000 characters fails');
select ok(pg_temp.has('u-officer', pg_temp.create_q(pg_temp.base() || '{"translations":{"en":{"title":"","summary":"","body":""}}}'), 'translations.en.title'), 'a draft needs a title in at least one language');
select ok(pg_temp.has('u-officer', pg_temp.create_q(jsonb_set(pg_temp.base(), '{audience,visibility}', '"leadership"') || '{"publicMirror":true}'), 'publicMirror'), 'leadership plus publicMirror fails on publicMirror');
select ok(pg_temp.fields('u-officer', pg_temp.create_q(jsonb_set(pg_temp.base(), '{audience,chapterIds}', '["c0a00000-0000-4000-8000-000000000099"]'))) in ('PT422', 'PT403') or pg_temp.has('u-officer', pg_temp.create_q(jsonb_set(pg_temp.base(), '{audience,chapterIds}', '["c0a00000-0000-4000-8000-000000000099"]')), 'audience.chapterIds'), 'an unknown chapter fails');
select ok(pg_temp.has('x-nat-officer', pg_temp.create_q(jsonb_set(jsonb_set(pg_temp.base(), '{audience,scope}', '"multi_chapter"'), '{audience,chapterIds}', '["c0a00000-0000-4000-8000-000000000001"]')), 'audience.chapterIds'), 'a multi-chapter post needs at least two chapters');
select ok(pg_temp.has('u-officer', pg_temp.create_q(pg_temp.base() || '{"attachments":[{"id":"x","name":"a.pdf","fileType":"pdf","size":1}]}'), 'attachments'), 'attachments must be empty on create');
select ok(pg_temp.has('u-officer', pg_temp.create_q(pg_temp.base() || '{"photos":[{"id":"f0f00000-0000-4000-8000-0000000000aa","storagePath":"x","width":10,"height":10,"alt":{"en":"a","bg":"б"}}]}'), 'photos'), 'photos must be empty on create');
select ok(pg_temp.has('u-officer', pg_temp.create_q(pg_temp.base() || jsonb_build_object('relatedIds', (select jsonb_agg(gen_random_uuid()) from generate_series(1, 11)))), 'relatedIds'), 'more than 10 related posts fail');

-- ready rules ------------------------------------------------------------------------------------------------
select ok(pg_temp.has('u-s03', format('select public.submit_post(%L)', pg_temp.pid(12)), 'translations.bg.title'), 'a draft without a Bulgarian version cannot be submitted (translations.bg.title)');
select ok(pg_temp.has('u-s12', format('select public.publish_post(%L)', pg_temp.pid(12)), 'translations.bg.title'), 'a draft without a Bulgarian version cannot be published');
select ok(pg_temp.has('u-s12', format('select public.update_post(%L, %L::jsonb)', pg_temp.pid(5), (pg_temp.base() #- '{translations,bg}')::text), 'translations.bg.title'), 'a published post must stay complete in both languages');
select is(pg_temp.fields('u-officer', format('select public.update_post(%L, %L::jsonb)', pg_temp.pid(13), (pg_temp.base() #- '{translations,bg}')::text)), 'XXOK0', 'a draft may be saved with one language only');
select is(pg_temp.fields('u-officer', 'select public.create_post(''[]''::jsonb)'), '{"input": "validation.invalid"}', 'a non-object input is a PT422 on input');

-- photos -------------------------------------------------------------------------------------------------------
-- the storage object of an existing path of post 5, so only the rule under test can fail
insert into storage.objects (bucket_id, name, owner_id, metadata) values
  ('post-photos', pg_temp.pid(5)::text || '/f0f00000-0000-4000-8000-0000000000a1.jpg', tests.uid('u-s12')::text, '{"mimetype":"image/jpeg","size":1000}');
create function pg_temp.photo(path text, alt_bg text default 'описание') returns jsonb language sql as $$
  select pg_temp.base() || jsonb_build_object('photos', jsonb_build_array(jsonb_build_object(
    'id', 'f0f00000-0000-4000-8000-0000000000a1', 'storagePath', path, 'width', 800, 'height', 600, 'alt', jsonb_build_object('en', 'description', 'bg', alt_bg)))) $$;
create function pg_temp.upd(n int, j jsonb) returns text language sql as $$
  select format('select public.update_post(%L, %L::jsonb)', pg_temp.pid(n), j::text) $$;

select is(pg_temp.fields('u-s12', pg_temp.upd(5, pg_temp.photo(pg_temp.pid(5)::text || '/f0f00000-0000-4000-8000-0000000000a1.jpg'))), 'XXOK0', 'a photo with an object in the post folder is accepted');
select ok(pg_temp.has('u-s12', pg_temp.upd(5, pg_temp.photo(pg_temp.pid(5)::text || '/f0f00000-0000-4000-8000-0000000000a1.jpg', '')), 'photos.0.alt.bg'), 'a photo without a Bulgarian description fails on photos.0.alt.bg');
select ok(pg_temp.has('u-s12', pg_temp.upd(5, pg_temp.photo(pg_temp.pid(4)::text || '/f0f00000-0000-4000-8000-000000000001.jpg')), 'photos.0.storagePath'), 'a path from another post''s folder fails');
select ok(pg_temp.has('u-s12', pg_temp.upd(5, pg_temp.photo(pg_temp.pid(5)::text || '/f0f00000-0000-4000-8000-0000000000ff.jpg')), 'photos.0.storagePath'), 'a path without a storage object fails');
select ok(pg_temp.has('u-s12', pg_temp.upd(5, pg_temp.base() || jsonb_build_object('photos', (select jsonb_agg(pg_temp.photo(pg_temp.pid(5)::text || '/f0f00000-0000-4000-8000-0000000000a1.jpg') -> 'photos' -> 0) from generate_series(1, 7)))), 'photos'), 'a 7th photo fails');

-- the table CHECKs block a bypass (owner writes; the CHECKs fire before the audit guard at commit) -------------
select throws_ok(format($$insert into public.post_photos (id, post_id, position, storage_path, mime_type, size_bytes, width, height, alt_en, alt_bg)
  values (gen_random_uuid(), %L, 6, %L, 'image/jpeg', 1000, 10, 10, 'a', 'б')$$, pg_temp.pid(5), pg_temp.pid(5)::text || '/f0f00000-0000-4000-8000-0000000000b1.jpg'), '23514', null, 'a photo at position 6 violates the table CHECK');
select throws_ok(format($$insert into public.post_photos (id, post_id, position, storage_path, mime_type, size_bytes, width, height, alt_en, alt_bg)
  values (gen_random_uuid(), %L, 1, 'elsewhere/x.jpg', 'image/jpeg', 1000, 10, 10, 'a', 'б')$$, pg_temp.pid(5)), '23514', null, 'a storage path outside <post>/<uuid>.<ext> violates the table CHECK');
select throws_ok(format($$insert into public.post_photos (id, post_id, position, storage_path, mime_type, size_bytes, width, height, alt_en, alt_bg)
  values (gen_random_uuid(), %L, 1, %L, 'image/jpeg', 3145729, 10, 10, 'a', 'б')$$, pg_temp.pid(5), pg_temp.pid(5)::text || '/f0f00000-0000-4000-8000-0000000000b2.jpg'), '23514', null, 'a photo over 3 MB violates the table CHECK');
select throws_ok(format($$update public.posts set audience_visibility = 'leadership', public_requested = true where id = %L$$, pg_temp.pid(7)), '23514', null, 'leadership plus a public request violates the table CHECK');
select throws_ok(format($$update public.posts set pinned = true where id = %L$$, pg_temp.pid(17)), '23514', null, 'a pinned archived post violates the table CHECK');
select throws_ok(format($$update public.posts set chapter_ids = '{}' where id = %L$$, pg_temp.pid(5)), '23514', null, 'a chapter post without a chapter violates the audience CHECK');
select throws_ok(format($$insert into public.post_related (post_id, related_post_id, position) values (%L, %L, 3)$$, pg_temp.pid(5), pg_temp.pid(5)), '23514', null, 'a post cannot be related to itself');
select throws_ok(format($$insert into public.post_attachments (id, post_id, position, name, file_type, size_bytes) values (gen_random_uuid(), %L, 10, 'a.pdf', 'pdf', 1)$$, pg_temp.pid(1)), '23514', null, 'an attachment at position 10 violates the table CHECK');

select * from finish();
rollback;
