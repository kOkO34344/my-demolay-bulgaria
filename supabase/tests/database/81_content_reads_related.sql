-- Content reads: the ids list_posts returns equal the ids a plain select returns (visible set = RLS set),
-- invisible posts are PT404, reads are private and idempotent, the unread count equals the unread feed,
-- and related posts never leak. Clock fixed at 2026-06-01.
begin;
select plan(27);
select tests.set_now('2026-06-01T00:00:00Z');

create function pg_temp.pid(n int) returns uuid language sql immutable as $$
  select ('a0' || lpad(n::text, 2, '0') || '0000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.rls_ids(p text) returns text language sql as $$
  select coalesce(string_agg(r ->> 'id', ',' order by r ->> 'id'), '') from jsonb_array_elements(tests.rows_as(p, 'select id from public.posts')) r $$;
create function pg_temp.list_ids(p text, q text default '{}') returns text language sql as $$
  select coalesce(string_agg(i ->> 'id', ',' order by i ->> 'id'), '')
    from jsonb_array_elements(tests.rows_as(p, format('select public.list_posts(%L::jsonb) as l', q)) -> 0 -> 'l' -> 'items') i $$;

-- visible set = RLS set, per persona ------------------------------------------------------------------------------------
select is(pg_temp.list_ids('u-member'), pg_temp.rls_ids('u-member'), 'list_posts equals the RLS set: ordinary member');
select is(pg_temp.list_ids('u-par1'), pg_temp.rls_ids('u-par1'), 'list_posts equals the RLS set: linked parent');
select is(pg_temp.list_ids('u-officer'), pg_temp.rls_ids('u-officer'), 'list_posts equals the RLS set: secretary');
select is(pg_temp.list_ids('u-s12'), pg_temp.rls_ids('u-s12'), 'list_posts equals the RLS set: chairman');
select is(pg_temp.list_ids('x-ch2-chairman'), pg_temp.rls_ids('x-ch2-chairman'), 'list_posts equals the RLS set: ch-2 chairman');
select is(pg_temp.list_ids('x-multi'), pg_temp.rls_ids('x-multi'), 'list_posts equals the RLS set: multi-chapter officer');
select is(pg_temp.list_ids('u-national-officer'), pg_temp.rls_ids('u-national-officer'), 'list_posts equals the RLS set: national coordinator');
select is(pg_temp.list_ids('u-admin'), pg_temp.rls_ids('u-admin'), 'list_posts equals the RLS set: administrator');
select is(pg_temp.list_ids('u-s08'), pg_temp.rls_ids('u-s08'), 'list_posts equals the RLS set: ordinary minor');
select is(tests.rows_as('u-member', 'select public.list_posts(''{}'') as l') -> 0 -> 'l' ->> 'total', '6', 'the total counts the visible posts');
select is(pg_temp.list_ids('u-member', '{"feed":"national"}'), (select string_agg(pg_temp.pid(n)::text, ',' order by pg_temp.pid(n)::text) from unnest(array[1]) n), 'the national feed shows the published national post');
select is(pg_temp.list_ids('u-s12', '{"status":"submitted"}'), (select string_agg(pg_temp.pid(n)::text, ',' order by pg_temp.pid(n)::text) from unnest(array[14, 15]) n), 'a chairman lists the ch-1 submissions');
select is(pg_temp.list_ids('u-officer', '{"authoredByMe":true,"status":"draft"}'), pg_temp.pid(13)::text, 'authoredByMe narrows the list to the caller''s posts');
select ok(tests.throws_code('u-member', 'select public.list_posts(''{"bogus":1}'')', 'PT422'), 'an unknown query key is a PT422');
select ok(tests.throws_code('anon', 'select public.list_posts(''{}'')', '42501'), 'anon cannot call list_posts');

-- get_post ------------------------------------------------------------------------------------------------------------------
select ok(tests.throws_code('u-member', format('select public.get_post(%L)', pg_temp.pid(13)), 'PT404'), 'get_post of a draft the caller cannot see is PT404');
select ok(tests.throws_code('x-ch2-chairman', format('select public.get_post(%L)', pg_temp.pid(8)), 'PT404'), 'get_post of another chapter''s leadership post is PT404');
select ok(tests.throws_code('u-member', format('select public.get_post(%L)', pg_temp.pid(8)), 'PT404'), 'get_post of a leadership post is PT404 for a member');
select ok(tests.throws_code('x-locked-suspended', format('select public.get_post(%L)', pg_temp.pid(6)), 'PT403'), 'a locked account is refused');

-- mark_post_read ------------------------------------------------------------------------------------------------------------
select tests.rows_as('u-member', format('select public.mark_post_read(%L)', pg_temp.pid(6)));
select tests.rows_as('u-member', format('select public.mark_post_read(%L)', pg_temp.pid(6)));
select is((select count(*)::int from public.post_reads where post_id = pg_temp.pid(6) and user_id = tests.uid('u-member')), 1, 'mark_post_read is idempotent');
select ok(tests.throws_code('u-member', format('select public.mark_post_read(%L)', pg_temp.pid(13)), 'PT404'), 'marking an invisible post read is PT404');
select is(tests.rows_as('u-s08', 'select count(*)::int as n from public.post_reads') -> 0 ->> 'n', '1', 'a member sees only their own reads');
select is(tests.rows_as('u-s12', 'select count(*)::int as n from public.post_reads') -> 0 ->> 'n', '0', 'a chairman sees nobody else''s reads');

-- unread count ---------------------------------------------------------------------------------------------------------------
select is(tests.rows_as('u-member', 'select public.post_unread_count() as n') -> 0 ->> 'n',
  (jsonb_array_length(tests.rows_as('u-member', 'select public.list_posts(''{"unreadOnly":true}''::jsonb) -> ''items'' as i') -> 0 -> 'i'))::text, 'post_unread_count equals the unread feed');

-- related posts -----------------------------------------------------------------------------------------------------------------
create function pg_temp.related(p text, n int) returns text language sql as $$
  select coalesce(string_agg(substr(i ->> 'id', 3, 2)::int::text, ',' order by ord), '')
    from jsonb_array_elements(tests.rows_as(p, format('select public.get_related_posts(%L) as r', pg_temp.pid(n))) -> 0 -> 'r') with ordinality t(i, ord) $$;
select is(pg_temp.related('u-member', 6), '5,7', 'related posts of the food drive: the stored link first, the invisible leadership post dropped, topped up from the chapter');
select is(pg_temp.related('u-officer', 6), '5,8,7', 'a secretary sees the stored leadership link as well, in stored order, then the top-up');
select ok(tests.throws_code('u-member', format('select public.get_related_posts(%L)', pg_temp.pid(8)), 'PT404'), 'related posts of an invisible post are PT404');

select * from finish();
rollback;
