-- Content lockdown: no write grant on any content table for anyone, anon blocked on tables and RPCs,
-- public_posts readable by anon, and the commit-time audit guard (an unaudited or wrongly labelled
-- write fails with audit_missing; an unrelated audit row does not satisfy it).
begin;
select plan(44);

create function pg_temp.pid(n int) returns uuid language sql immutable as $$
  select ('a0' || lpad(n::text, 2, '0') || '0000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;

-- grants -----------------------------------------------------------------------------------------
select is((select count(*)::int from information_schema.role_table_grants
            where grantee = 'authenticated' and table_schema = 'public'
              and table_name in ('posts', 'post_translations', 'post_photos', 'post_attachments', 'post_related', 'post_reads', 'post_transitions')
              and privilege_type <> 'SELECT'), 0, 'authenticated has no write privilege on any content table');
select is((select count(*)::int from information_schema.column_privileges
            where grantee = 'authenticated' and table_schema = 'public' and privilege_type in ('INSERT', 'UPDATE')
              and table_name in ('posts', 'post_translations', 'post_photos', 'post_attachments', 'post_related', 'post_reads', 'post_transitions')), 0,
  'authenticated has no column-level write privilege either');
select is((select count(*)::int from information_schema.role_table_grants
            where grantee = 'anon' and table_schema = 'public'
              and table_name in ('posts', 'post_translations', 'post_photos', 'post_attachments', 'post_related', 'post_reads', 'post_transitions')), 0,
  'anon has no privilege on any content table');
select is((select count(*)::int from information_schema.role_table_grants
            where grantee = 'authenticated' and table_schema = 'public' and table_name = 'post_transitions'), 0,
  'post_transitions has no grant for authenticated (definer code only)');
select is((select array_agg(c.relname::text order by c.relname) from pg_class c
            where c.relnamespace = 'public'::regnamespace and c.relname ~ '^post' and c.relkind = 'r' and c.relrowsecurity and c.relforcerowsecurity),
  array['post_attachments', 'post_photos', 'post_reads', 'post_related', 'post_transitions', 'post_translations', 'posts'],
  'every content table has RLS enabled and forced');

-- direct writes fail for every kind of persona, a system administrator included ---------------------
select ok(tests.throws_code('u-admin', $$ insert into public.posts (author_id, audience_scope) values (tests.uid('u-admin'), 'national') $$, '42501'), 'u-admin cannot insert into posts');
select ok(tests.throws_code('u-admin', $$ update public.posts set pinned = true $$, '42501'), 'u-admin cannot update posts');
select ok(tests.throws_code('u-admin', $$ delete from public.posts $$, '42501'), 'u-admin cannot delete from posts');
select ok(tests.throws_code('u-officer', $$ insert into public.post_translations (post_id, locale, title) values ('a0130000-0000-4000-8000-000000000013'::uuid, 'en', 'x') $$, '42501'), 'a secretary cannot insert a translation directly');
select ok(tests.throws_code('u-s12', $$ update public.post_translations set title = 'x' $$, '42501'), 'a chairman cannot update a translation directly');
select ok(tests.throws_code('u-national-officer', $$ delete from public.post_photos $$, '42501'), 'a national coordinator cannot delete photos directly');
select ok(tests.throws_code('u-officer', $$ insert into public.post_attachments (post_id, position, name, file_type, size_bytes) values ('a0130000-0000-4000-8000-000000000013'::uuid, 0, 'a', 'pdf', 1) $$, '42501'), 'attachments cannot be inserted directly');
select ok(tests.throws_code('u-officer', $$ insert into public.post_related (post_id, related_post_id, position) values ('a0130000-0000-4000-8000-000000000013'::uuid, 'a0050000-0000-4000-8000-000000000005'::uuid, 0) $$, '42501'), 'related links cannot be inserted directly');
select ok(tests.throws_code('u-member', $$ insert into public.post_reads (post_id, user_id) values ('a0050000-0000-4000-8000-000000000005'::uuid, tests.uid('u-member')) $$, '42501'), 'reads cannot be inserted directly');
select ok(tests.throws_code('u-admin', $$ select * from public.post_transitions $$, '42501'), 'post_transitions cannot be read by a client');

-- anon ---------------------------------------------------------------------------------------------
select ok(tests.throws_code('anon', $$ select * from public.posts $$, '42501'), 'anon cannot read posts');
select ok(tests.throws_code('anon', $$ select * from public.post_translations $$, '42501'), 'anon cannot read translations');
select ok(tests.throws_code('anon', $$ select * from public.post_photos $$, '42501'), 'anon cannot read photos');
select ok(tests.throws_code('anon', $$ select * from public.post_reads $$, '42501'), 'anon cannot read reads');
select ok(tests.throws_code('anon', $$ select public.create_post('{}'::jsonb) $$, '42501'), 'anon cannot execute create_post');
select ok(tests.throws_code('anon', $$ select public.update_post('a0050000-0000-4000-8000-000000000005'::uuid, '{}'::jsonb) $$, '42501'), 'anon cannot execute update_post');
select ok(tests.throws_code('anon', $$ select public.submit_post('a0050000-0000-4000-8000-000000000005'::uuid) $$, '42501'), 'anon cannot execute submit_post');
select ok(tests.throws_code('anon', $$ select public.withdraw_post('a0050000-0000-4000-8000-000000000005'::uuid) $$, '42501'), 'anon cannot execute withdraw_post');
select ok(tests.throws_code('anon', $$ select public.publish_post('a0050000-0000-4000-8000-000000000005'::uuid) $$, '42501'), 'anon cannot execute publish_post');
select ok(tests.throws_code('anon', $$ select public.return_post('a0050000-0000-4000-8000-000000000005'::uuid, 'x') $$, '42501'), 'anon cannot execute return_post');
select ok(tests.throws_code('anon', $$ select public.archive_post('a0050000-0000-4000-8000-000000000005'::uuid) $$, '42501'), 'anon cannot execute archive_post');
select ok(tests.throws_code('anon', $$ select public.restore_post('a0050000-0000-4000-8000-000000000005'::uuid) $$, '42501'), 'anon cannot execute restore_post');
select ok(tests.throws_code('anon', $$ select public.approve_post_public('a0050000-0000-4000-8000-000000000005'::uuid) $$, '42501'), 'anon cannot execute approve_post_public');
select ok(tests.throws_code('anon', $$ select public.mark_post_read('a0050000-0000-4000-8000-000000000005'::uuid) $$, '42501'), 'anon cannot execute mark_post_read');
select ok(tests.throws_code('anon', $$ select public.set_post_translation('a0050000-0000-4000-8000-000000000005'::uuid, 'en', 'a', 'b', 'c') $$, '42501'), 'anon cannot execute set_post_translation');
select ok(tests.throws_code('anon', $$ select public.review_post_translation('a0050000-0000-4000-8000-000000000005'::uuid, 'en') $$, '42501'), 'anon cannot execute review_post_translation');
select ok(tests.throws_code('anon', $$ select public.list_posts() $$, '42501'), 'anon cannot execute list_posts');
select ok(tests.throws_code('anon', $$ select public.get_post('a0050000-0000-4000-8000-000000000005'::uuid) $$, '42501'), 'anon cannot execute get_post');
select ok(tests.throws_code('anon', $$ select public.get_related_posts('a0050000-0000-4000-8000-000000000005'::uuid) $$, '42501'), 'anon cannot execute get_related_posts');
select ok(tests.throws_code('anon', $$ select public.post_unread_count() $$, '42501'), 'anon cannot execute post_unread_count');
select is(jsonb_array_length(tests.rows_as('anon', 'select id from public.public_posts')), 1, 'anon reads the one signed-off post through public_posts');

-- the commit-time guard -----------------------------------------------------------------------------
create function pg_temp.insert_post_sql() returns text language sql as $$
  select format($q$ insert into public.posts (id, status, audience_scope, chapter_ids, chapter_id, author_id)
                   values (extensions.gen_random_uuid(), 'draft', 'chapter', array[%L::uuid], %L::uuid, tests.uid('u-officer')) $q$,
                'c0a00000-0000-4000-8000-000000000001', 'c0a00000-0000-4000-8000-000000000001') $$;
select throws_ok($$ do $d$ begin execute pg_temp.insert_post_sql(); set constraints all immediate; end $d$ $$,
  'P0001', 'audit_missing', 'a direct insert into posts fails audit_missing');
select throws_ok($$ do $d$ begin update public.posts set pinned = not pinned where id = pg_temp.pid(5); set constraints all immediate; end $d$ $$,
  'P0001', 'audit_missing', 'a direct update of posts fails audit_missing');
select throws_ok($$ do $d$ begin
    perform internal.audit_append('chapter.updated', 'chapter', pg_temp.pid(5)::text, null, null, 'messages.audit.chapterUpdated');
    update public.posts set pinned = not pinned where id = pg_temp.pid(5);
    set constraints all immediate; end $d$ $$,
  'P0001', 'audit_missing', 'an audit row of another entity type does not satisfy the guard');
select throws_ok($$ do $d$ begin
    perform internal.audit_append('event.created', 'announcement', pg_temp.pid(5)::text, null, null, 'messages.audit.eventCreated');
    update public.posts set pinned = not pinned where id = pg_temp.pid(5);
    set constraints all immediate; end $d$ $$,
  'P0001', 'audit_missing', 'an action outside the registered list does not satisfy the guard');
select throws_ok($$ do $d$ begin
    perform internal.audit_append('post.updated', 'announcement', pg_temp.pid(6)::text, null, null, 'messages.audit.postUpdated');
    update public.posts set pinned = not pinned where id = pg_temp.pid(5);
    set constraints all immediate; end $d$ $$,
  'P0001', 'audit_missing', 'an audit row for another post does not satisfy the guard');
select lives_ok($$ do $d$ begin
    perform internal.audit_append('post.updated', 'announcement', pg_temp.pid(5)::text, null, null, 'messages.audit.postUpdated');
    update public.posts set pinned = not pinned where id = pg_temp.pid(5);
    set constraints all immediate; end $d$ $$,
  'a matching audit row of the same transaction satisfies the guard');
select is((select count(*)::int from internal.require_audit_registry where table_name::text in
            ('posts', 'post_translations', 'post_photos', 'post_attachments', 'post_related')), 5, 'the five written content tables are registered with the audit guard');
select is((select count(*)::int from internal.require_audit_registry where table_name::text in ('post_reads', 'post_transitions')), 0, 'post_reads and post_transitions are not registered');

select * from finish();
rollback;
