-- Accounts (M3.5): the questionnaire (own answers) and the audience insights (bug 7: k rule,
-- per-cell and complementary suppression, bands never merged).
begin;
select plan(52);
select tests.set_now('2026-06-01T00:00:00Z');

create function pg_temp.call(p text, q text) returns jsonb language sql as $$
  select tests.rows_as(p, 'select ' || q || ' as r') -> 0 -> 'r'
$$;
create function pg_temp.err(q text, p text) returns text language plpgsql as $$
declare v_state text; v_msg text;
begin
  perform tests.as_persona(p);
  begin
    execute q;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    perform tests.reset();
    return v_state || ':' || v_msg;
  end;
  perform tests.reset();
  return 'ok';
end $$;
create function pg_temp.numbers(j jsonb) returns int[] language sql as $$
  select coalesce(array_agg((m[1])::int), '{}') from regexp_matches(regexp_replace(j::text, '"[A-Za-z0-9_]+"', '', 'g'), '(-?[0-9]+)', 'g') m
$$;

-- mine
select ok(tests.throws_code('anon', 'select public.onboarding_mine()', '42501'), 'anon cannot read onboarding');
select ok(tests.throws_code('x-locked-pending', 'select public.onboarding_mine()', 'PT403'), 'a pending account is refused');
select ok(tests.throws_code('x-locked-suspended', 'select public.onboarding_mine()', 'PT403'), 'a suspended account is refused');
select ok(tests.throws_code('x-locked-expelled', 'select public.onboarding_submit(array[''leadership''], array[''saturdays''], ''{}'')', 'PT403'), 'an expelled account cannot submit');
select is(tests.keys(pg_temp.call('u-s01', 'public.onboarding_mine()')), array['ageBand', 'answers', 'memberType', 'questions', 'state'], 'onboarding_mine has the exact keys');
select is(pg_temp.call('u-s01', 'public.onboarding_mine()') ->> 'state', 'completed', 'a member who answered is completed');
select is(pg_temp.call('u-officer', 'public.onboarding_mine()') ->> 'state', 'skipped', 'a member who skipped is skipped');
select is(pg_temp.call('x-senior', 'public.onboarding_mine()') ->> 'state', 'not_started', 'a member without a row is not_started');
select is(pg_temp.call('u-s01', 'public.onboarding_mine()') -> 'answers' -> 'interests', '["leadership", "service", "sports"]'::jsonb, 'answers are returned in catalogue order');
select is(pg_temp.call('u-s08', 'public.onboarding_mine()') ->> 'ageBand', '12_17', 'the age band comes from the date of birth');
select is(pg_temp.call('u-par1', 'public.onboarding_mine()') -> 'questions' -> 'interests', 'null'::jsonb, 'parents are not asked about interests');
select is(pg_temp.call('u-par1', 'public.onboarding_mine()') -> 'questions' -> 'helpOffers', '["driving", "event_help", "fundraising", "photography"]'::jsonb, 'parents are offered their own ways of helping');

-- submit
select is(pg_temp.err('select public.onboarding_submit(''{}'', array[''saturdays''], ''{}'')', 'x-senior'), 'PT422:onboarding.errors.pickOne', 'an active-type member must pick an interest');
select is(pg_temp.err('select public.onboarding_submit(array[''leadership''], ''{}'', ''{}'')', 'x-senior'), 'PT422:onboarding.errors.pickOne', 'availability is required');
select is(pg_temp.err('select public.onboarding_submit(array[''chess''], array[''saturdays''], ''{}'')', 'x-senior'), 'PT422:validation.invalid', 'an unknown interest is refused');
select is(pg_temp.err('select public.onboarding_submit(array[''leadership''], array[''saturdays''], array[''driving''])', 'x-senior'), 'PT422:validation.invalid', 'a help offer not offered to the type is refused');
select is(pg_temp.err('select public.onboarding_submit(array[''leadership''], ''{}'', ''{}'')', 'u-par1'), 'PT422:validation.invalid', 'a parent cannot answer the interests question');
create temp table sub as select pg_temp.call('x-senior', 'public.onboarding_submit(array[''ritual'', ''leadership'', ''ritual''], array[''sundays'', ''saturdays''], array[''photography'', ''mentoring''])') as r;
select is((select r ->> 'state' from sub), 'completed', 'submit completes the questionnaire');
select is((select r -> 'answers' from sub), '{"interests": ["leadership", "ritual"], "availability": ["saturdays", "sundays"], "helpOffers": ["photography", "mentoring"]}'::jsonb, 'answers are stored normalised in catalogue order without duplicates');
select is((select completed_at from public.onboarding_answers where user_id = tests.uid('x-senior')), '2026-06-01T00:00:00Z'::timestamptz, 'completed_at is set from the clock');
select is((select count(*)::int from public.audit_log where actor_id = tests.uid('x-senior') and action like 'onboarding%'), 0, 'no audit row for self data');
select is(pg_temp.call('u-par1', 'public.onboarding_submit(''{}'', ''{}'', array[''driving'', ''event_help''])') ->> 'state', 'completed', 'a parent may submit help offers only');
select is((select count(*)::int from public.onboarding_answers where user_id = tests.uid('x-senior')), 1, 'a second submit updates the single row');
-- skip
select is(pg_temp.call('u-treasurer', 'public.onboarding_skip()') ->> 'state', 'skipped', 'skip marks the questionnaire skipped');
select is(pg_temp.call('x-senior', 'public.onboarding_skip()') ->> 'state', 'completed', 'skip does not undo a completed questionnaire');

-- insights: who
select ok(tests.throws_code('anon', 'select public.onboarding_insights()', '42501'), 'anon cannot read insights');
select ok(tests.throws_code('u-member', 'select public.onboarding_insights()', 'PT403'), 'an ordinary member gets PT403');
select ok(tests.throws_code('u-par1', 'select public.onboarding_insights()', 'PT403'), 'a linked parent gets PT403');
select ok(tests.throws_code('x-ch2-chairman', 'select public.onboarding_insights(''c0a00000-0000-4000-8000-000000000001'')', 'PT403'), 'the ch-2 chairman cannot read ch-1');
select ok(tests.throws_code('u-s01', 'select public.onboarding_insights(''c0a00000-0000-4000-8000-000000000002'')', 'PT403'), 'the ch-1 master councilor cannot read ch-2');
select ok(tests.throws_code('u-admin', 'select public.onboarding_insights(gen_random_uuid())', 'PT404'), 'an unknown chapter is PT404');
select ok(tests.throws_code('x-locked-pending', 'select public.onboarding_insights()', 'PT403'), 'a locked account is refused');

-- insights: bug 7
create temp table ins as select pg_temp.call('u-s01', 'public.onboarding_insights(''c0a00000-0000-4000-8000-000000000001'')') as r;
select is(tests.keys((select r from ins)), array['ageBands', 'availability', 'chapterId', 'helpOffers', 'interests', 'members', 'minGroupSize', 'respondents', 'suppressed'], 'insights have the exact keys');
select is((select r ->> 'members' from ins), '17', 'ch-1 has 17 active non-parent members');
select is((select r ->> 'respondents' from ins), '8', 'eight completed the questionnaire (parents excluded)');
select is((select r -> 'interests' ->> 'leadership' from ins), '8', 'a cell of eight is reported');
select is((select r -> 'interests' ->> 'service' from ins), '5', 'a cell of exactly k is reported');
select is((select r -> 'interests' -> 'sports' from ins), 'null'::jsonb, 'bug 7: a cell of four inside a large chapter is null');
select is((select r -> 'interests' -> 'arts' from ins), 'null'::jsonb, 'bug 7: a cell of three is null');
select is((select r -> 'helpOffers' ->> 'event_help' from ins), '7', 'parents count in the help offers (six members and one parent)');
select is((select tests.keys(r -> 'ageBands') from ins), array['12_17', '18_20', '21_29', '30_plus'], 'bug 7: the four age bands are always present, never merged');
select is((select (select min(n) from unnest(pg_temp.numbers(r -> 'interests') || pg_temp.numbers(r -> 'availability') || pg_temp.numbers(r -> 'ageBands') || pg_temp.numbers(r -> 'helpOffers')) n) >= app.limit('INSIGHTS_MIN_GROUP') from ins), true, 'bug 7: no reported number is below INSIGHTS_MIN_GROUP');
select is((select (r ->> 'minGroupSize')::int from ins), 5, 'the group size comes from app.limit');
-- a small population and a chapter with few respondents
select is(pg_temp.call('u-admin', 'public.onboarding_insights(''c0a00000-0000-4000-8000-000000000003'')') ->> 'suppressed', 'true', 'bug 7: a population below k is suppressed');
select is(pg_temp.numbers(pg_temp.call('u-admin', 'public.onboarding_insights(''c0a00000-0000-4000-8000-000000000003'')') - 'minGroupSize' - 'chapterId'), '{}'::int[], 'bug 7: every count of a suppressed population is null');
select is(pg_temp.call('u-p01', 'public.onboarding_insights(''c0a00000-0000-4000-8000-000000000002'')') -> 'respondents', 'null'::jsonb, 'ch-2: respondents below k are null');
select is(pg_temp.numbers(pg_temp.call('u-p01', 'public.onboarding_insights(''c0a00000-0000-4000-8000-000000000002'')') -> 'interests'), '{}'::int[], 'ch-2: with fewer than k respondents every answer count is null');
select is(pg_temp.call('u-national-officer', 'public.onboarding_insights()') ->> 'members',
  (select sum((r ->> 'members')::int)::text from (select pg_temp.call('u-national-officer', format('public.onboarding_insights(%L)', c.id)) as r from public.chapters c) q where r ->> 'members' is not null),
  'the all-chapters total adds up exactly the cells each chapter releases');
select is((select count(*)::int from public.chapters c where pg_temp.call('u-national-officer', format('public.onboarding_insights(%L)', c.id)) -> 'members' = 'null'::jsonb) > 0
          and (pg_temp.call('u-national-officer', 'public.onboarding_insights()') ->> 'members')::int < (select count(*)::int from public.members where status = 'active' and member_type <> 'parent'), true,
  'a chapter below k contributes nothing to the all-chapters total, so scope differencing reveals nothing');

-- the suppression function itself (the age bands are never merged: complementary suppression)
select is(internal.suppress_insights('{"members":30,"respondents":20,"interests":{"a":9},"availability":{"b":9},"helpOffers":{"c":9},"ageBands":{"14_17":10,"18_20":4,"21_29":6,"30_plus":10}}', 5) -> 'ageBands',
  '{"14_17": 10, "18_20": null, "21_29": null, "30_plus": 10}'::jsonb, 'bug 7: one suppressed band forces the next smallest to be suppressed too');
select is(internal.suppress_insights('{"members":30,"respondents":20,"interests":{"a":9},"availability":{"b":9},"helpOffers":{"c":9},"ageBands":{"14_17":10,"18_20":4,"21_29":3,"30_plus":13}}', 5) -> 'ageBands',
  '{"14_17": 10, "18_20": null, "21_29": null, "30_plus": 13}'::jsonb, 'two suppressed bands need no further suppression');
select is(internal.suppress_insights('{"members":30,"respondents":3,"interests":{"a":9},"availability":{"b":9},"helpOffers":{"c":9},"ageBands":{"14_17":10,"18_20":11,"21_29":12,"30_plus":13}}', 5),
  '{"members": 30, "respondents": null, "interests": {"a": null}, "availability": {"b": null}, "helpOffers": {"c": null}, "ageBands": {"14_17": 10, "18_20": 11, "21_29": 12, "30_plus": 13}, "suppressed": false}'::jsonb,
  'respondents below k null all answer counts');

select * from finish();
rollback;
