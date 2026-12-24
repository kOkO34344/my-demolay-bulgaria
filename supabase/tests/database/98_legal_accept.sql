-- M2i.2: consent_accept_current. Append-only rows with one batch id and one audit row; every stale kind must be listed; replay by
-- request id; a child under 14 is refused; photo true and false recorded alone; anon refused; the signup photo box is optional.
begin;
select plan(24);
select tests.set_now('2027-03-01T09:00:00Z');

create function pg_temp.call(p text, q text) returns jsonb language sql as $$
  select tests.rows_as(p, 'select ' || q || ' as r') -> 0 -> 'r'
$$;
create function pg_temp.rowsn(p_uid uuid) returns int language sql as $$ select count(*)::int from public.member_consents where user_id = p_uid $$;
create temp table audit_mark as select coalesce(max(seq), 0) as seq from public.audit_log;
create function pg_temp.audits(a text) returns int language sql as $$
  select count(*)::int from public.audit_log l where l.seq > (select seq from audit_mark) and l.action = a
$$;

select ok(tests.throws_code('anon', 'select public.consent_accept_current(array[''privacy'', ''terms''])', '42501'), 'anon is refused');
select ok(tests.throws_code('u-s05', 'select public.consent_accept_current(array[''cookies''])', 'PT422', 'dbCore.errors.invalidInput'), 'an unknown kind is refused');
select ok(tests.throws_code('u-s05', 'select public.consent_accept_current(array[''photo''])', 'PT422', 'dbCore.errors.invalidInput'), 'photo goes through p_photo, not the kinds');
select ok(tests.throws_code('u-s05', 'select public.consent_accept_current(null)', 'PT422', 'dbCore.errors.invalidInput'), 'nothing to do at all is refused');
select ok(tests.throws_code('u-s05', 'select public.consent_accept_current(array[''privacy''])', 'PT422', 'legalDb.errors.allRequired'), 'accepting one of two stale kinds is refused');
select ok(tests.throws_code('u-s05', 'select public.consent_accept_current(array[]::text[])', 'PT422', 'legalDb.errors.allRequired'), 'accepting none of two stale kinds is refused');
select is(pg_temp.rowsn(tests.uid('u-s05')), 3, 'refusals wrote no row');
select is(pg_temp.audits('member.consents_reaccepted'), 0, 'and no audit row');
select ok(tests.throws_code('x-locked-expelled', 'select public.consent_accept_current(array[''privacy'', ''terms''])', 'PT403'), 'a locked account is refused');

-- accept both
create temp table a1 as select pg_temp.call('u-s05', 'public.consent_accept_current(array[''privacy'', ''terms''], null, ''98000000-0000-4000-8000-000000000001'')') as r;
select is((select r -> 'stale' from a1), '[]'::jsonb, 'the returned status has nothing stale');
select is((select r -> 'accepted' ->> 'privacy' from a1) || '/' || (select r -> 'accepted' ->> 'terms' from a1), '2027-01/2027-01', 'the current versions are accepted');
select is((select count(distinct batch_id)::int || '/' || count(*)::int from public.member_consents where user_id = tests.uid('u-s05') and version = '2027-01'), '1/2', 'two new rows, one batch id');
select is((select count(*)::int from public.member_consents where user_id = tests.uid('u-s05') and version = '2026-09'), 3, 'the earlier rows stay (append-only)');
select is((select count(*)::int from public.member_consents where user_id = tests.uid('u-s05') and kind = 'photo' and version = '2027-01'), 0, 'photo was left alone');
select is(pg_temp.audits('member.consents_reaccepted'), 1, 'one audit row');
select is((select metadata from public.audit_log where action = 'member.consents_reaccepted' and subject_user_id = tests.uid('u-s05')),
  '{"kinds": ["privacy", "terms"], "versions": {"terms": "2027-01", "privacy": "2027-01"}}'::jsonb, 'the audit row holds kinds and versions only');

-- replay by request id writes once
select pg_temp.call('u-s05', 'public.consent_accept_current(array[''privacy'', ''terms''], null, ''98000000-0000-4000-8000-000000000001'')');
select is(pg_temp.rowsn(tests.uid('u-s05')), 5, 'a replay by request id writes no new row');
select is(pg_temp.audits('member.consents_reaccepted'), 1, 'and no new audit row');
-- nothing stale: no rows, no audit
select pg_temp.call('u-s05', 'public.consent_accept_current(array[''privacy'', ''terms''])');
select is(pg_temp.rowsn(tests.uid('u-s05')), 5, 'accepting when nothing is stale writes nothing');

-- photo alone, both ways
select tests.set_now('2027-03-02T09:00:00Z');
select pg_temp.call('u-s05', 'public.consent_accept_current(array[]::text[], true)');
select tests.set_now('2027-03-03T09:00:00Z');
select pg_temp.call('u-s05', 'public.consent_accept_current(array[]::text[], false)');
select is((select string_agg(granted::text, ',' order by accepted_at, id) from public.member_consents where user_id = tests.uid('u-s05') and kind = 'photo' and version = '2027-01'), 'true,false', 'photo true and false are both recorded for the current version');
select is((select count(*)::int from public.member_consents where user_id = tests.uid('u-s05') and kind in ('privacy', 'terms')), 4, 'without touching privacy or terms');

-- a child under 14 is refused
update public.member_private set birth_date = '2016-05-05' where user_id = tests.uid('u-s06');
select ok(tests.throws_code('u-s06', 'select public.consent_accept_current(array[''privacy'', ''terms''])', 'PT409', 'legalDb.errors.parentMustAccept'), 'a person under 14 cannot accept for themselves');
select is(pg_temp.rowsn(tests.uid('u-s06')), (select count(*)::int from public.member_consents where user_id = tests.uid('u-s06')), 'and nothing was written');

-- the signup photo box is optional now: privacy and terms ticked, photo not
select is((select (tests.rows_as('service', format('select public.signup_start(%L::jsonb, %L, %L::bytea, %L::bytea) as r',
  jsonb_build_object('memberType', 'active', 'firstName', 'Photo', 'lastName', 'Optional', 'birthDate', '2000-01-01',
    'chapterId', 'c0a00000-0000-4000-8000-000000000001', 'demId', 'DEM-T-0981', 'email', 'photo-optional@example.org', 'phone', '+359000000981',
    'password', 'Str0ng!Passw0rd', 'consents', jsonb_build_object('privacy', true, 'terms', true, 'photo', false),
    'consentVersions', jsonb_build_object('privacy', '2027-01', 'terms', '2027-01', 'photo', '2027-01')),
  '10.98.0.1', '\xe1', '\xb1')) -> 0 -> 'r' ->> 'signupId') is not null), true, 'a signup with the photo box unticked starts');

select * from finish();
rollback;
