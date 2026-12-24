-- Owner decision 2026-12-24: only officers ask for the public mirror. Fictional subjects only; rolled back.
begin;
select plan(5);
select tests.set_now('2026-06-01T09:00:00Z');

create function pg_temp.own(p_mirror boolean) returns text language sql as $$
  select jsonb_build_object(
    'translations', jsonb_build_object(
      'en', jsonb_build_object('title', 'Spring camp', 'summary', 'Short', 'body', 'Long body text'),
      'bg', jsonb_build_object('title', 'Пролетен лагер', 'summary', 'Кратко', 'body', 'Дълъг текст')),
    'audience', jsonb_build_object('scope', 'chapter', 'chapterIds', '["c0a00000-0000-4000-8000-000000000001"]'::jsonb, 'visibility', 'all_members'),
    'pinned', false, 'attachments', '[]'::jsonb, 'relatedIds', '[]'::jsonb, 'photos', '[]'::jsonb, 'publicMirror', p_mirror)::text $$;
create function pg_temp.mk(p text, p_mirror boolean) returns uuid language sql as $$
  select (tests.rows_as(p, format('select public.create_post(%L::jsonb) as r', pg_temp.own(p_mirror))) -> 0 -> 'r' ->> 'id')::uuid $$;
create function pg_temp.req(p_id uuid) returns boolean language sql as $$ select public_requested from public.posts where id = p_id $$;

create temp table t as select pg_temp.mk('u-member', true) as member_post, pg_temp.mk('u-officer', true) as officer_post;

select is(pg_temp.req((select member_post from t)), false, 'an active member asking for the public mirror on create gets no request');
select is(pg_temp.req((select officer_post from t)), true, 'an officer asking for the public mirror on create keeps the request');

select lives_ok(format($$ select tests.rows_as('u-member', format('select public.update_post(%%L::uuid, %%L::jsonb)', %L, %L)) $$,
  (select member_post from t), pg_temp.own(true)), 'a member may still save the own draft with the switch on');
select is(pg_temp.req((select member_post from t)), false, 'but the request stays off');

update public.posts set public_requested = true where id = (select member_post from t);
select tests.rows_as('u-member', format('select public.update_post(%L::uuid, %L::jsonb)', (select member_post from t), pg_temp.own(false)));
select is(pg_temp.req((select member_post from t)), true, 'a member editing a draft an officer flagged does not clear the request');

select * from finish();
rollback;
