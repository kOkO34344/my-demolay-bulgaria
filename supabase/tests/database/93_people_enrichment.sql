-- People registry (M2d.1): the enrichment answers. Own row only, 50 to 500 characters, at most six social accounts, no audit row for
-- the member's own answers, readable by person.restricted.read holders through enrichment_list (audited, count only).
begin;
select plan(23);
select tests.set_now('2026-12-22 09:00:00+00');

create function pg_temp.err(p text, q text) returns text language plpgsql as $$
declare v_state text; v_msg text;
begin
  perform tests.as_persona(p);
  begin
    execute q;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    perform tests.reset();
    return v_state || '|' || v_msg;
  end;
  perform tests.reset();
  return 'no error';
end $$;
create function pg_temp.call(p text, q text) returns jsonb language sql as $$
  select tests.rows_as(p, 'select ' || q || ' as r') -> 0 -> 'r'
$$;
create temp table audit_mark as select coalesce(max(seq), 0) as seq from public.audit_log;
create function pg_temp.audit_since(a text) returns int language sql as $$
  select count(*)::int from public.audit_log l where l.seq > (select seq from audit_mark) and l.action = a
$$;
create function pg_temp.txt(n int) returns text language sql as $$ select repeat('x', n) $$;

select is(pg_temp.call('u-member', 'public.enrichment_mine()'), '{"answered":false,"interestsText":null,"studyWorkField":null,"skillsToDevelop":null,"preferredEventType":null,"socialMedia":[],"completedAt":null,"skippedAt":null}'::jsonb, 'a member with no answers sees an empty record');
select ok(tests.throws_code('anon', 'select public.enrichment_mine()', '42501'), 'anon cannot execute enrichment_mine');
select is(pg_temp.err('u-member', format('select public.enrichment_submit(%L::jsonb)', '{}')), 'PT422|peopleDb.errors.enrichmentEmpty', 'a submission with no answer is refused');
select is(pg_temp.err('u-member', format('select public.enrichment_submit(jsonb_build_object(''interestsText'', %L))', pg_temp.txt(49))), 'PT422|peopleDb.errors.enrichmentLength', '49 characters are too few');
select is(pg_temp.err('u-member', format('select public.enrichment_submit(jsonb_build_object(''interestsText'', %L))', pg_temp.txt(501))), 'PT422|peopleDb.errors.enrichmentLength', '501 characters are too many');
select is(pg_temp.err('u-member', 'select public.enrichment_submit(''{"socialMedia":[1,2,3,4,5,6,7]}'')'), 'PT422|peopleDb.errors.socialMedia', 'seven social accounts are refused');
select is(pg_temp.err('u-member', 'select public.enrichment_submit(''{"bio":"x"}'')'), 'PT422|dbCore.errors.invalidInput', 'an unknown key is refused');
select is((select count(*)::int from public.member_enrichment where user_id = tests.uid('u-member')), 0, 'refusals wrote nothing');

select is(pg_temp.call('u-member', format('public.enrichment_submit(jsonb_build_object(''interestsText'', %L, ''preferredEventType'', %L, ''socialMedia'', ''[{"network":"instagram","handle":"synthetic.member"}]''::jsonb))', pg_temp.txt(50), pg_temp.txt(500))) ->> 'answered', 'true', 'fifty and 500 characters are accepted');
select is((select interests_text is not null and study_work_field is null and social_media -> 0 ->> 'handle' = 'synthetic.member' from public.member_enrichment where user_id = tests.uid('u-member')), true, 'only the given answers are stored');
select is(pg_temp.audit_since('enrichment.submitted') + (select count(*)::int from public.audit_log l where l.seq > (select seq from audit_mark)), 0, 'the member''s own answers write no audit row');
select is(pg_temp.call('u-member', 'public.enrichment_mine()') ->> 'interestsText', pg_temp.txt(50), 'enrichment_mine returns the own answers');
select is(pg_temp.call('u-officer', 'public.enrichment_mine()') ->> 'answered', 'false', 'another member sees only their own (empty) record');
select is(pg_temp.call('u-s01', 'public.enrichment_skip()') ->> 'skippedAt' is not null, true, 'a skip is recorded');
select is(pg_temp.call('u-s01', 'public.enrichment_skip()') ->> 'answered', 'false', 'and a second skip is harmless');

-- enrichment_list
create temp table el as select pg_temp.call('u-admin', 'public.enrichment_list(''{}'')') as r;
select is((select r ->> 'total' from el), '2', 'the system administrator lists both rows');
select is((select tests.keys(x) from el, jsonb_array_elements(r -> 'items') x limit 1),
  array['chapterId', 'chapterName', 'completedAt', 'displayName', 'interestsText', 'personId', 'preferredEventType', 'skillsToDevelop', 'skippedAt', 'socialMedia', 'studyWorkField', 'userId'], 'an item has the listed keys');
select is(pg_temp.audit_since('enrichment.viewed'), 1, 'the read is audited once');
select is((select metadata from public.audit_log l where l.seq > (select seq from audit_mark) and l.action = 'enrichment.viewed'), '{"count":2}'::jsonb, 'with a count only');
select is(pg_temp.err('u-member', 'select public.enrichment_list(''{}'')'), 'PT403|dbCore.errors.forbidden', 'a member cannot list the answers');
select is(pg_temp.err('u-officer', 'select public.enrichment_list(''{}'')'), 'PT403|dbCore.errors.forbidden', 'a chapter officer cannot list the answers');
select is(pg_temp.audit_since('enrichment.viewed'), 1, 'refusals wrote no audit row');
select is(has_table_privilege('authenticated', 'public.member_enrichment', 'select'), false, 'the table has no select grant for authenticated');

select * from finish();
rollback;
