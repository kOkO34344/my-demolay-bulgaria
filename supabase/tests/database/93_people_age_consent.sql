-- People registry (M2d.1): the minimum age 12 (accepted at 12, refused at 11, also through a claim), the first age band 12_17, and the
-- single consent box (three consents, one batch id and version) for a self-signup.
begin;
select plan(16);
select tests.set_now('2026-12-22 09:00:00+00');

create function pg_temp.err(q text) returns text language plpgsql as $$
declare v_state text; v_msg text;
begin
  perform tests.as_service();
  begin
    execute q;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    perform tests.reset();
    return v_state || '|' || v_msg;
  end;
  perform tests.reset();
  return 'ok';
end $$;
create function pg_temp.pl(k text, birth text, over jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('memberType', 'active', 'firstName', 'Age', 'lastName', initcap(k), 'birthDate', birth,
    'chapterId', 'c0a00000-0000-4000-8000-000000000001', 'demId', 'AGE-' || upper(k), 'email', k || '@example.org',
    'phone', '+359' || lpad((abs(hashtext(k)) % 1000000000)::text, 9, '0'), 'password', 'Str0ng!Passw0rd', 'parentEmail', 'parent-' || k || '@example.org',
    'consents', jsonb_build_object('privacy', true, 'terms', true, 'photo', true),
    'consentVersions', jsonb_build_object('privacy', '2027-01', 'terms', '2027-01', 'photo', '2027-01')) || over
$$;
create function pg_temp.start_sql(pl jsonb, ip text) returns text language sql as $$
  select format('select public.signup_start(%L::jsonb, %L, %L::bytea, %L::bytea)', pl, ip, '\xe1', '\xb1')
$$;

select is(pg_temp.err(pg_temp.start_sql(pg_temp.pl('twelve', '2014-12-22'), '10.6.0.1')), 'ok', 'a person who turns 12 today is accepted');
select is(pg_temp.err(pg_temp.start_sql(pg_temp.pl('eleven', '2014-12-23'), '10.6.0.2')), 'PT422|signup.errors.tooYoung', 'a person who turns 12 tomorrow is refused');
select is(pg_temp.err(pg_temp.start_sql(pg_temp.pl('self-adult', '2000-01-01', '{"parentEmail":null}'), '10.6.0.3')), 'ok', 'an adult self-signup needs no parent address');
select is((select consents from public.signup_drafts where email = 'self-adult@example.org'), '{"privacy":"2027-01","terms":"2027-01","photo":"2027-01"}'::jsonb, 'a self-signup stores the single box (three consents)');
select is(pg_temp.err(pg_temp.start_sql(pg_temp.pl('nobox', '2000-01-01', '{"consents":{"privacy":true,"photo":true}}'), '10.6.0.4')), 'PT422|signup.errors.consentRequired', 'a missing terms box is refused');
select is(pg_temp.err(pg_temp.start_sql(pg_temp.pl('oldver', '2000-01-01', '{"consentVersions":{"privacy":"2020-01","terms":"2027-01","photo":"2027-01"}}'), '10.6.0.5')), 'PT422|signup.errors.consentRequired', 'a stale consent version is refused');
select is((select count(*)::int from public.signup_drafts where email in ('nobox@example.org', 'oldver@example.org', 'eleven@example.org')), 0, 'refusals write no draft');

-- the age bands
select is(internal.age_band(date '2014-12-22'), '12_17', 'a 12-year-old is in the first band, 12_17');
select is(internal.age_band(date '2008-12-23'), '12_17', 'a 17-year-old is too');
select is(internal.age_band(date '2008-12-22'), '18_20', 'an 18-year-old is in 18_20');
select is((select tests.keys(internal.onboarding_insights_raw(array['c0a00000-0000-4000-8000-000000000001'::uuid]) -> 'ageBands')), array['12_17', '18_20', '21_29', '30_plus'], 'the insights have the 12_17 band first');
select is((select '14_17' = any (tests.keys(internal.onboarding_insights_raw(array['c0a00000-0000-4000-8000-000000000001'::uuid]) -> 'ageBands'))), false, 'and no 14_17 band');
select is((select count(*)::int from public.public_chapters where slug like 'bulgaria-%'), 0, 'the placeholder chapters are not in the public chapter view');
select is((select count(*)::int from jsonb_array_elements(tests.rows_as('u-member', 'select public.chapter_list() as r') -> 0 -> 'r') x where x ->> 'slug' like 'bulgaria-%'), 0, 'nor in chapter_list');
select is((select count(*)::int from jsonb_array_elements(public.signup_options() -> 'chapters') x where x -> 'name' ->> 'en' like 'Bulgaria%'), 0, 'nor in the signup picker');
select is((select count(*)::int from public.chapters where kind <> 'chapter') >= 3, true, 'but they exist for person records');

select * from finish();
rollback;
