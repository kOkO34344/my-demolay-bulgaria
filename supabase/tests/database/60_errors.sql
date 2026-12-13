-- Error helpers: SQLSTATE and HTTP class per helper (supabase/errors.ts is the typed table); an unknown
-- permission code raises PT422 dbCore.errors.unknownPermission from every app.can*, chapters_for,
-- holds_* and can_for.
begin;
select plan(42);

create function pg_temp.err(q text) returns jsonb language plpgsql as $$
declare s text; m text; h text; d text;
begin
  execute q;
  return null;
exception when others then
  get stacked diagnostics s = returned_sqlstate, m = message_text, h = pg_exception_hint, d = pg_exception_detail;
  return jsonb_build_object('state', s, 'message', m, 'hint', h, 'detail', d);
end $$;

select is(pg_temp.err($$ select internal.raise_unauthorized() $$) ->> 'state', 'PT401', 'raise_unauthorized raises PT401 (HTTP 401)');
select is(pg_temp.err($$ select internal.raise_unauthorized() $$) ->> 'message', 'dbCore.errors.unauthorized', 'raise_unauthorized carries its i18n key');
select is(pg_temp.err($$ select internal.raise_forbidden('dbCore.errors.forbidden') $$) ->> 'state', 'PT403', 'raise_forbidden raises PT403 (HTTP 403)');
select is(pg_temp.err($$ select internal.raise_forbidden('dbCore.errors.forbidden') $$) ->> 'hint', 'permission_denied', 'raise_forbidden defaults to permission_denied');
select is(pg_temp.err($$ select internal.raise_forbidden('dbCore.errors.forbidden', 'self_action') $$) ->> 'hint', 'self_action', 'raise_forbidden carries the reason in the hint');
select is(pg_temp.err($$ select internal.raise_not_found() $$) ->> 'state', 'PT404', 'raise_not_found raises PT404 (HTTP 404)');
select is(pg_temp.err($$ select internal.raise_not_found() $$) ->> 'message', 'dbCore.errors.notFound', 'raise_not_found defaults to dbCore.errors.notFound');
select is(pg_temp.err($$ select internal.raise_conflict('dbCore.errors.lastAdmin') $$) ->> 'state', 'PT409', 'raise_conflict raises PT409 (HTTP 409)');
select is(pg_temp.err($$ select internal.raise_conflict('dbCore.errors.lastAdmin') $$) ->> 'message', 'dbCore.errors.lastAdmin', 'raise_conflict carries its i18n key');
select is(pg_temp.err($$ select internal.raise_validation('dbCore.errors.invalidInput', '{"field":"reason"}'::jsonb) $$) ->> 'state', 'PT422', 'raise_validation raises PT422 (HTTP 422)');
select is(pg_temp.err($$ select internal.raise_validation('dbCore.errors.invalidInput', '{"field":"reason"}'::jsonb) $$) ->> 'detail', '{"field": "reason"}', 'raise_validation carries the field detail as JSON');
select is(
  (select array_agg(distinct pg_temp.err(format('select internal.%I(%s)', f.n, f.args)) ->> 'state' order by pg_temp.err(format('select internal.%I(%s)', f.n, f.args)) ->> 'state')
     from (values ('raise_unauthorized', ''), ('raise_forbidden', '''k'''), ('raise_not_found', ''), ('raise_conflict', '''k'''), ('raise_validation', '''k''')) f (n, args)),
  array['PT401', 'PT403', 'PT404', 'PT409', 'PT422'], 'every helper raises a PTxxx state whose last three digits are the HTTP status');

-- native codes the adapter maps (23505 conflict, 23514 validation)
select throws_ok($$ insert into public.chapters (slug, name_en, name_bg, city_en, city_bg) values ('sveta-sofia', 'x', 'x', 'x', 'x') $$, '23505', null, 'a duplicate slug raises 23505');
select throws_ok($$ insert into public.chapters (slug, name_en, name_bg, city_en, city_bg) values ('Bad Slug', 'x', 'x', 'x', 'x') $$, '23514', null, 'an invalid slug raises 23514');

-- unknown permission codes, from every helper, as an authenticated persona
select ok(tests.throws_code('u-member', $$ select app.can('nope.perm') $$, 'PT422', 'dbCore.errors.unknownPermission'), 'app.can rejects an unknown permission');
select ok(tests.throws_code('u-member', $$ select app.can('nope.perm', '{"chapterId": null}') $$, 'PT422', 'dbCore.errors.unknownPermission'), 'app.can rejects an unknown permission with a target');
select ok(tests.throws_code('u-member', $$ select app.can_anywhere('nope.perm') $$, 'PT422', 'dbCore.errors.unknownPermission'), 'app.can_anywhere rejects an unknown permission');
select ok(tests.throws_code('u-member', $$ select app.can_in_chapter('nope.perm', 'c0a00000-0000-4000-8000-000000000001') $$, 'PT422', 'dbCore.errors.unknownPermission'), 'app.can_in_chapter rejects an unknown permission');
select ok(tests.throws_code('u-member', $$ select app.can_national('nope.perm') $$, 'PT422', 'dbCore.errors.unknownPermission'), 'app.can_national rejects an unknown permission');
select ok(tests.throws_code('u-member', $$ select app.can_obj('nope.perm', null) $$, 'PT422', 'dbCore.errors.unknownPermission'), 'app.can_obj rejects an unknown permission');
select ok(tests.throws_code('u-member', $$ select app.can_owner('nope.perm', null) $$, 'PT422', 'dbCore.errors.unknownPermission'), 'app.can_owner rejects an unknown permission');
select ok(tests.throws_code('u-member', $$ select app.can_any_chapter('nope.perm', array['c0a00000-0000-4000-8000-000000000001']::uuid[]) $$, 'PT422', 'dbCore.errors.unknownPermission'), 'app.can_any_chapter rejects an unknown permission');
select ok(tests.throws_code('u-member', $$ select app.can_all_chapters('nope.perm', array['c0a00000-0000-4000-8000-000000000001']::uuid[]) $$, 'PT422', 'dbCore.errors.unknownPermission'), 'app.can_all_chapters rejects an unknown permission');
select ok(tests.throws_code('u-member', $$ select app.can_read_addressed('nope.perm', 'chapter', array['c0a00000-0000-4000-8000-000000000001']::uuid[]) $$, 'PT422', 'dbCore.errors.unknownPermission'), 'app.can_read_addressed rejects an unknown permission');
select ok(tests.throws_code('u-member', $$ select app.can_any_of(array['event.read', 'nope.perm']) $$, 'PT422', 'dbCore.errors.unknownPermission'), 'app.can_any_of rejects an unknown permission in the list');
select ok(tests.throws_code('u-member', $$ select app.chapters_for('nope.perm') $$, 'PT422', 'dbCore.errors.unknownPermission'), 'app.chapters_for rejects an unknown permission');
select ok(tests.throws_code('u-member', $$ select app.holds_all_chapters('nope.perm') $$, 'PT422', 'dbCore.errors.unknownPermission'), 'app.holds_all_chapters rejects an unknown permission');
select ok(tests.throws_code('u-member', $$ select app.holds_national('nope.perm') $$, 'PT422', 'dbCore.errors.unknownPermission'), 'app.holds_national rejects an unknown permission');
select throws_ok($$ select internal.can_for(tests.uid('u-member'), 'nope.perm', '{}', internal.now()) $$, 'PT422', 'dbCore.errors.unknownPermission', 'internal.can_for rejects an unknown permission');
select throws_ok($$ select internal.audience_with_permission('nope.perm', null) $$, 'PT422', 'dbCore.errors.unknownPermission', 'audience_with_permission rejects an unknown permission');
select ok(tests.throws_code('u-member', $$ select public.can_i('nope.perm', '{}') $$, 'PT422', 'dbCore.errors.unknownPermission'), 'can_i rejects an unknown permission');
select ok(tests.throws_code('u-member', $$ select public.can_i('event.read', '[1]') $$, 'PT422'), 'can_i rejects a malformed target');
select ok(tests.throws_code('anon', $$ select app.can('event.read') $$, '42501'), 'anon cannot call app.can at all');

-- a null auth.uid() is false, never an error
select is(tests.rows_as('u-member', $$ select app.can('event.read') as v $$) -> 0 ->> 'v', 'true', 'a real permission code is accepted');
select is(internal.can_for(null, 'event.read', '{}', internal.now()), false, 'can_for(null) is false');
select is(app.limit('MIN_REASON_LENGTH'), 5, 'app.limit reads app.limits');
select throws_ok($$ select app.limit('NOPE') $$, 'PT422', 'dbCore.errors.unknownLimit', 'a missing limit raises (SQL fails closed)');
select is(internal.iso('2026-06-01T10:20:30.123Z'::timestamptz), '2026-06-01T10:20:30.123Z', 'iso() matches toISOString');
select is(internal.loc('a', 'б'), '{"en": "a", "bg": "б"}'::jsonb, 'loc() builds the localized object');
select is(internal.age_on('2010-06-02', '2026-06-01'), 15, 'age_on counts completed years only');

-- no function takes the raise helpers away from anon/authenticated by accident
select is(has_function_privilege('authenticated', 'internal.raise_forbidden(text, text)', 'execute'), false, 'authenticated cannot call internal.raise_*');
select is(has_function_privilege('anon', 'internal.raise_forbidden(text, text)', 'execute'), false, 'anon cannot call internal.raise_*');

select * from finish();
rollback;
