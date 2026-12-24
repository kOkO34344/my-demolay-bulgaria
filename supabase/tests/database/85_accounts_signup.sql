-- Accounts (M3.5): signup_start / resend / verify / finalize, invitation-driven signups (bug 1), purge.
begin;
select plan(76);
select tests.set_now('2026-06-01T00:00:00Z');
-- This file covers the SMS-on behaviour (the switch is off without the row; see 93_people_phone_switch).
insert into internal.settings (key, value) values ('phone_verification', 'on');

-- a valid payload; `over` replaces keys
create function pg_temp.pl(over jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('memberType', 'active', 'firstName', 'Test', 'lastName', 'Applicant', 'birthDate', '2009-03-03',
    'chapterId', 'c0a00000-0000-4000-8000-000000000001', 'demId', 'DEM-T-0001', 'email', 'applicant@example.org', 'phone', '+359000000911',
    'password', 'Str0ng!Passw0rd', 'consents', jsonb_build_object('privacy', true, 'terms', true, 'photo', true),
    'consentVersions', jsonb_build_object('privacy', '2027-01', 'terms', '2027-01', 'photo', '2027-01')) || over
$$;
create function pg_temp.start_sql(pl jsonb, ip text default '10.0.0.1') returns text language sql as $$
  select format('select public.signup_start(%L::jsonb, %L, %L::bytea, %L::bytea)', pl, ip, '\xe1', '\xb1')
$$;
create function pg_temp.draft(pl jsonb, ip text) returns uuid language sql as $$
  select (tests.rows_as('service', pg_temp.start_sql(pl, ip) || ' as r') -> 0 -> 'r' ->> 'signupId')::uuid
$$;
create function pg_temp.verify_ok(p_id uuid) returns jsonb language sql as $$
  select tests.rows_as('service', format('select public.signup_verify(%L, %L::bytea, %L::bytea) as r', p_id, '\xe1', '\xb1')) -> 0 -> 'r'
$$;
create function pg_temp.finalize(p_id uuid, p_uid uuid) returns jsonb language sql as $$
  select tests.rows_as('service', format('select public.signup_finalize(%L, %L) as r', p_id, p_uid)) -> 0 -> 'r'
$$;
create function pg_temp.mk_auth(p_id uuid, p_email text) returns uuid language plpgsql as $$
begin
  insert into auth.users (id, email) values (p_id, p_email);
  return p_id;
end $$;
-- 'ok' or 'SQLSTATE:message' of a statement run as a persona
create function pg_temp.err(q text, p text default 'service') returns text language plpgsql as $$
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

-- signup_options
select is(tests.keys(tests.rows_as('anon', 'select public.signup_options() as r') -> 0 -> 'r'), array['chapters', 'consentVersions'], 'signup_options returns chapters and consent versions');
select is(jsonb_array_length(tests.rows_as('anon', 'select public.signup_options() as r') -> 0 -> 'r' -> 'chapters'), 4, 'signup_options lists the four active, non-fictional chapters (not the fictional one)');
select is(tests.rows_as('anon', 'select public.signup_options() as r') -> 0 -> 'r' -> 'consentVersions', '{"privacy":"2027-01","terms":"2027-01","photo":"2027-01"}'::jsonb, 'signup_options returns the current versions');

-- signup_start: result shape and what is stored
create temp table s1 as select tests.rows_as('service', pg_temp.start_sql(pg_temp.pl(), '10.0.1.1') || ' as r') -> 0 -> 'r' as r;
select is(tests.keys((select r from s1)), array['expiresAt', 'signupId'], 'signup_start returns only {signupId, expiresAt}');
select is((select r ->> 'expiresAt' from s1), '2026-06-01T00:30:00.000Z', 'the draft expires after 30 minutes');
select is((select left(password_hash, 4) from public.signup_drafts where id = ((select r ->> 'signupId' from s1))::uuid), '$2a$', 'the password is stored as a bcrypt hash');
select is((select count(*)::int from public.signup_drafts d where d::text like '%Str0ng!Passw0rd%'), 0, 'no plaintext password anywhere in the draft table text');
select is((select email_code_hash from public.signup_drafts where id = ((select r ->> 'signupId' from s1))::uuid), '\xe1'::bytea, 'only the code hash is stored');
select is((select consents from public.signup_drafts where id = ((select r ->> 'signupId' from s1))::uuid), '{"privacy":"2027-01","terms":"2027-01","photo":"2027-01"}'::jsonb, 'the signed consent versions are stored (single box: all three)');

-- validation
select is(pg_temp.err(pg_temp.start_sql(pg_temp.pl('{"birthDate":"2014-06-01","email":"a14@example.org","phone":"+359000000912"}'), '10.0.1.2')), 'ok', 'age 12 is accepted');
select is(pg_temp.err(pg_temp.start_sql(pg_temp.pl('{"birthDate":"2014-06-02","email":"a13@example.org","phone":"+359000000913"}'), '10.0.1.3')), 'PT422:signup.errors.tooYoung', 'age 11 gives PT422 on birthDate');
select is(pg_temp.err(pg_temp.start_sql(pg_temp.pl('{"memberType":"advisor","birthDate":"2009-03-03","email":"adv17@example.org","phone":"+359000000914"}'), '10.0.1.4')), 'PT422:signup.errors.adultRequired', 'an advisor of 17 is blocked');
select is(pg_temp.err(pg_temp.start_sql(pg_temp.pl('{"memberType":"parent","childDemId":"DEM-BG-9003","demId":null,"birthDate":"2009-03-03","email":"par17@example.org","phone":"+359000000915"}'), '10.0.1.5')), 'PT422:signup.errors.adultRequired', 'a parent of 17 is blocked');
select is(pg_temp.err(pg_temp.start_sql(pg_temp.pl('{"memberType":"active","birthDate":"1990-01-01","email":"old@example.org","phone":"+359000000916"}'), '10.0.1.6')), 'ok', 'an "active" member aged 21 or more is not blocked (the verifier is told)');
select tests.set_now('2027-06-01T00:00:00Z');
select is(pg_temp.err(pg_temp.start_sql(pg_temp.pl('{"birthDate":"2014-06-02","email":"a13b@example.org","phone":"+359000000917"}'), '10.0.1.7')), 'ok', 'with the clock a year later the 11-year-old is valid');
select tests.set_now('2026-06-01T00:00:00Z');
select is(pg_temp.err(pg_temp.start_sql(pg_temp.pl('{"consentVersions":{"privacy":"2026-12","terms":"2027-01","photo":"2027-01"},"email":"stale@example.org","phone":"+359000000918"}'), '10.0.1.8')), 'PT422:signup.errors.consentRequired', 'a stale consent version is refused');
select is(pg_temp.err(pg_temp.start_sql(pg_temp.pl('{"consents":{"privacy":true,"terms":false,"photo":false},"email":"noterms@example.org","phone":"+359000000919"}'), '10.0.1.9')), 'PT422:signup.errors.consentRequired', 'terms must be accepted');
select is(pg_temp.err(pg_temp.start_sql(pg_temp.pl('{"chapterId":"c0a00000-0000-4000-8000-000000000005","email":"fict@example.org","phone":"+359000000920"}'), '10.0.1.10')), 'PT422:validation.selectOption', 'the fictional chapter is not a signup target');
select is(pg_temp.err(pg_temp.start_sql(pg_temp.pl('{"chapterId":"c0a00000-0000-4000-8000-0000000000ff","email":"nochapter@example.org","phone":"+359000000921"}'), '10.0.1.11')), 'PT422:validation.selectOption', 'an unknown chapter is refused');
select is(pg_temp.err(pg_temp.start_sql(pg_temp.pl('{"password":"weak","email":"weak@example.org","phone":"+359000000922"}'), '10.0.1.12')), 'PT422:validation.passwordTooWeak', 'a weak password is refused');
select is(pg_temp.err(pg_temp.start_sql(pg_temp.pl('{"phone":"0888123456","email":"badphone@example.org"}'), '10.0.1.13')), 'PT422:messages.validation.phoneFormat', 'a phone that is not E.164 is refused');
select is(pg_temp.err(pg_temp.start_sql(pg_temp.pl('{"demId":"x","email":"baddem@example.org","phone":"+359000000923"}'), '10.0.1.14')), 'PT422:signup.errors.demIdFormat', 'a malformed DeM ID is refused');

-- rate limit: six starts per hour per e-mail; the seventh is refused
select is((select count(*)::int from generate_series(1, 6) i where pg_temp.err(pg_temp.start_sql(pg_temp.pl('{"email":"limited@example.org","phone":"+359000000930"}'), '10.0.2.' || i)) = 'ok'), 6, 'six starts for one e-mail are accepted');
select is(pg_temp.err(pg_temp.start_sql(pg_temp.pl('{"email":"limited@example.org","phone":"+359000000931"}'), '10.0.2.9')), 'PT409:accounts.errors.rateLimited', 'the seventh start in an hour is rate-limited (PT409)');
select is((select count(*)::int from public.rate_limits where key !~ '^[0-9a-f]{64}$'), 0, 'rate-limit keys are hashes');

-- resend and verify (a fresh draft)
create temp table s2 as select pg_temp.draft(pg_temp.pl('{"email":"flow@example.org","phone":"+359000000940"}'), '10.0.3.1') as id;
select is(pg_temp.err(format('select public.signup_resend(%L, %L::bytea, %L::bytea)', (select id from s2), '\xe2', '\xb2')), 'PT409:accounts.errors.rateLimited', 'resend inside the 60 s cooldown is refused');
select tests.set_now('2026-06-01T00:02:00Z');
select is(tests.keys(tests.rows_as('service', format('select public.signup_resend(%L, %L::bytea, %L::bytea) as r', (select id from s2), '\xe2', '\xb2')) -> 0 -> 'r'), array['expiresAt'], 'resend returns {expiresAt}');
select is((select email_code_hash from public.signup_drafts where id = (select id from s2)), '\xe2'::bytea, 'resend replaces the code hashes');
-- a wrong code is counted and named (returned, not raised, so that the counter survives)
select is(pg_temp.verify_ok((select id from s2)), '{"verified":false,"error":"signup.errors.wrongCode","field":"emailCode","attemptsLeft":4}'::jsonb, 'a wrong e-mail code is reported on emailCode with the attempts left');
select is((select failed_attempts from public.signup_drafts where id = (select id from s2)), 1, 'the failed attempt is counted (persisted)');
select is(tests.rows_as('service', format('select public.signup_verify(%L, %L::bytea, %L::bytea) as r', (select id from s2), '\xe2', '\xb1')) -> 0 -> 'r' ->> 'field', 'phoneCode', 'a wrong phone code is reported on phoneCode');
select is(tests.rows_as('service', format('select public.signup_verify(%L, %L::bytea, %L::bytea) as r', (select id from s2), '\xe2', '\xb2')) -> 0 -> 'r', '{"verified":true,"phoneVerified":true}'::jsonb, 'the right pair verifies (and says the phone was verified)');
select is((select verified_at is not null from public.signup_drafts where id = (select id from s2)), true, 'verified_at is set');
-- the fifth failure deletes the draft
create temp table s3 as select pg_temp.draft(pg_temp.pl('{"email":"five@example.org","phone":"+359000000941"}'), '10.0.3.2') as id;
select is((select count(*)::int from generate_series(1, 4) i where (tests.rows_as('service', format('select public.signup_verify(%L, %L::bytea, %L::bytea) as r', (select id from s3), '\x00', '\x00')) -> 0 -> 'r' ->> 'verified') = 'false'), 4, 'four wrong pairs are counted');
select is(tests.rows_as('service', format('select public.signup_verify(%L, %L::bytea, %L::bytea) as r', (select id from s3), '\x00', '\x00')) -> 0 -> 'r', '{"verified":false,"error":"signup.errors.tooManyAttempts","field":null,"attemptsLeft":0}'::jsonb, 'the fifth wrong pair ends the draft');
select is((select count(*)::int from public.signup_drafts where id = (select id from s3)), 0, 'the draft is deleted after the fifth failure');
select is(pg_temp.err(format('select public.signup_verify(%L, %L::bytea, %L::bytea)', (select id from s3), '\xe1', '\xb1')), 'PT404:signup.errors.expired', 'a deleted draft answers PT404');
-- resend limits
select tests.set_now('2026-06-01T00:00:00Z');
create temp table s4 as select pg_temp.draft(pg_temp.pl('{"email":"resend@example.org","phone":"+359000000942"}'), '10.0.3.3') as id;
select tests.set_now('2026-06-01T00:02:00Z');
select is(pg_temp.err(format('select public.signup_resend(%L, %L::bytea, %L::bytea)', (select id from s4), '\xe3', '\xb3')), 'ok', 'resend 1 is accepted');
select tests.set_now('2026-06-01T00:04:00Z');
select is(pg_temp.err(format('select public.signup_resend(%L, %L::bytea, %L::bytea)', (select id from s4), '\xe3', '\xb3')), 'ok', 'resend 2 is accepted');
select tests.set_now('2026-06-01T00:06:00Z');
select is(pg_temp.err(format('select public.signup_resend(%L, %L::bytea, %L::bytea)', (select id from s4), '\xe3', '\xb3')), 'ok', 'resend 3 is accepted');
select tests.set_now('2026-06-01T00:08:00Z');
select is(pg_temp.err(format('select public.signup_resend(%L, %L::bytea, %L::bytea)', (select id from s4), '\xe4', '\xb4')), 'PT409:accounts.errors.rateLimited', 'the fourth resend is refused');
select tests.set_now('2026-06-01T01:00:00Z');
select is(pg_temp.err(format('select public.signup_resend(%L, %L::bytea, %L::bytea)', (select id from s4), '\xe4', '\xb4')), 'PT404:signup.errors.expired', 'resend of an expired draft is PT404');
select tests.set_now('2026-06-01T00:00:00Z');

-- finalize
create temp table f1 as select pg_temp.finalize((select id from s2), pg_temp.mk_auth('70000000-0000-4000-8000-0000000000b1', 'flow@example.org')) as r;
select is((select r from f1), '{"status":"pending_verification"}'::jsonb, 'finalize returns pending_verification');
select is((select status || '/' || coalesce(dem_id, 'null') || '/' || is_fictional::text || '/' || member_type from public.members where user_id = '70000000-0000-4000-8000-0000000000b1'), 'pending/null/false/active', 'a pending member is created with no DeM ID');
select is((select position('@' in username) from public.members where user_id = '70000000-0000-4000-8000-0000000000b1'), 0, 'the username is never the e-mail');
select is((select first_name_en || '|' || first_name_bg || '|' || display_name_en || '|' || display_name_bg from public.members where user_id = '70000000-0000-4000-8000-0000000000b1'), 'Test|Test|Test Applicant|Test Applicant', 'the typed name is copied to both languages');
select is((select email::text || '/' || phone || '/' || birth_date::text from public.member_private where user_id = '70000000-0000-4000-8000-0000000000b1'), 'flow@example.org/+359000000940/2009-03-03', 'the confirmed contact data and birth date are stored');
select is((select array_agg(kind || ':' || version order by kind) from public.member_consents where user_id = '70000000-0000-4000-8000-0000000000b1'), array['photo:2027-01', 'privacy:2027-01', 'terms:2027-01'], 'the signed consents are recorded with their version (three boxes)');
select is((select claimed_dem_id from public.signup_requests where user_id = '70000000-0000-4000-8000-0000000000b1'), 'DEM-T-0001', 'the claimed DeM ID waits in signup_requests');
select is((select count(*)::int from public.audit_log where action = 'account.signup_submitted' and subject_user_id = '70000000-0000-4000-8000-0000000000b1'), 1, 'exactly one account.signup_submitted row');
select is((select count(*)::int from public.audit_log where subject_user_id = '70000000-0000-4000-8000-0000000000b1' and (metadata::text || summary::text) ~* '(@|Applicant|DEM-T-0001|flow)'), 0, 'the audit row holds no name, e-mail or DeM ID');
select is((select count(*)::int from public.signup_drafts where id = (select id from s2)), 0, 'the draft (with its password hash) is deleted at once');
select ok(tests.notified(tests.uid('u-national-officer'), 'messages.notifications.signupSubmitted'), 'the national coordinator (account.verify) is notified');
select ok(tests.notified(tests.uid('u-admin'), 'messages.notifications.signupSubmitted'), 'the system administrator is notified');
select ok(not tests.notified(tests.uid('u-s01'), 'messages.notifications.signupSubmitted'), 'the master councilor (no account.verify) is not notified');
select ok(not tests.notified(tests.uid('u-officer'), 'messages.notifications.signupSubmitted'), 'the secretary (no account.verify) is not notified');
select is(pg_temp.err(format('select public.signup_finalize(%L, %L)', gen_random_uuid(), gen_random_uuid())), 'PT404:signup.errors.expired', 'an unknown draft is PT404');
-- unverified drafts cannot be finalized
create temp table s5 as select pg_temp.draft(pg_temp.pl('{"email":"unver@example.org","phone":"+359000000943"}'), '10.0.4.1') as id;
select is(pg_temp.err(format('select public.signup_finalize(%L, %L)', (select id from s5), pg_temp.mk_auth('70000000-0000-4000-8000-0000000000b2', 'unver@example.org'))), 'PT422:dbCore.errors.invalidInput', 'an unverified draft cannot be finalized');
-- rollback: a failing later statement undoes everything (the auth user does not exist)
select pg_temp.verify_ok((select id from s5));
select is(left(pg_temp.err(format('select public.signup_finalize(%L, %L)', (select id from s5), '70000000-0000-4000-8000-0000000000e9')), 5), '23503', 'finalize with a missing auth user fails');
select is((select count(*)::int from public.signup_drafts where id = (select id from s5)) + (select count(*)::int from public.members where user_id = '70000000-0000-4000-8000-0000000000e9'), 1, 'full rollback: the draft is still there and no member was written');

-- bug 1: the invitation row decides, a typed DeM ID or child never wins
create temp table iv1 as select pg_temp.draft(pg_temp.pl('{"memberType":"parent","childDemId":"DEM-BG-9005","demId":null,"email":"someone.else@example.org","chapterId":"c0a00000-0000-4000-8000-000000000002","birthDate":"1985-02-02","phone":"+359000000950","invitationToken":"seed-token-pre-parent"}'), '10.0.5.1') as id;
select is((select email::text || '/' || chapter_id::text || '/' || member_type || '/' || child_dem_id from public.signup_drafts where id = (select id from iv1)),
  'pre.parent@example.org/c0a00000-0000-4000-8000-000000000001/parent/' || (select dem_id from public.members where user_id = tests.uid('u-s03')),
  'bug 1: e-mail, chapter, type and the child DeM ID come from the invitation row');
select pg_temp.verify_ok((select id from iv1));
create temp table iv1f as select pg_temp.finalize((select id from iv1), pg_temp.mk_auth('70000000-0000-4000-8000-0000000000b3', 'pre.parent@example.org')) as r;
select is((select r from iv1f), '{"status":"active"}'::jsonb, 'bug 1: a pre-approved parent invitation opens the account');
select is((select array_agg(child_id) from public.parent_child_links where parent_id = '70000000-0000-4000-8000-0000000000b3' and ended_at is null), array[tests.uid('u-s03')], 'bug 1: the parent is linked to the invitation''s child (u-s03), never the typed one');
select is((select status from public.members where user_id = '70000000-0000-4000-8000-0000000000b3'), 'active', 'the pre-approved parent is active');
select is((select count(*)::int from public.audit_log where subject_user_id = '70000000-0000-4000-8000-0000000000b3' and action in ('account.signup_submitted', 'account.approved', 'invitation.accepted')), 3, 'signup, acceptance and approval are each audited once');
select is((select status from public.invitations where id = '70000000-0000-4000-8000-000000000003'), 'accepted', 'the invitation is accepted');
select is(pg_temp.err(pg_temp.start_sql(pg_temp.pl('{"invitationToken":"seed-token-pre-parent","email":"again@example.org","phone":"+359000000951"}'), '10.0.5.2')), 'PT422:invitations.errors.invalidLink', 'a used invitation token is refused');
select is(pg_temp.err(pg_temp.start_sql(pg_temp.pl('{"invitationToken":"seed-token-revoked","email":"again@example.org","phone":"+359000000951"}'), '10.0.5.3')), 'PT422:invitations.errors.invalidLink', 'a revoked invitation token is refused');
select is(pg_temp.err(pg_temp.start_sql(pg_temp.pl('{"invitationToken":"seed-token-expired","email":"again@example.org","phone":"+359000000951"}'), '10.0.5.4')), 'PT422:invitations.errors.invalidLink', 'an expired invitation token is refused');
select is(pg_temp.err(pg_temp.start_sql(pg_temp.pl('{"invitationToken":"no-such-token","email":"again@example.org","phone":"+359000000951"}'), '10.0.5.5')), 'PT422:invitations.errors.invalidLink', 'an unknown invitation token is refused');
-- pre-approved active invitation takes the invitation's DeM ID
create temp table iv2 as select pg_temp.draft(pg_temp.pl('{"demId":"DEM-TYPED-9","invitationToken":"seed-token-pre-active","birthDate":"2008-02-02","phone":"+359000000952"}'), '10.0.5.6') as id;
select pg_temp.verify_ok((select id from iv2));
select pg_temp.finalize((select id from iv2), pg_temp.mk_auth('70000000-0000-4000-8000-0000000000b4', 'pre.active@example.org'));
select is((select dem_id || '/' || status from public.members where user_id = '70000000-0000-4000-8000-0000000000b4'), 'DEM-SEED-1002/active', 'bug 1: a pre-approved invitation gives its own DeM ID, not the typed one');
-- an invitation that is not pre-approved: the account waits, the inviter is recorded
create temp table iv3 as select pg_temp.draft(pg_temp.pl('{"invitationToken":"seed-token-pending","birthDate":"2008-02-02","phone":"+359000000953"}'), '10.0.5.7') as id;
select pg_temp.verify_ok((select id from iv3));
select is(pg_temp.finalize((select id from iv3), pg_temp.mk_auth('70000000-0000-4000-8000-0000000000b5', 'pending.invitee@example.org')), '{"status":"pending_verification"}'::jsonb, 'a not pre-approved invitation waits for a verifier');
select is((select invited_by from public.signup_requests where user_id = '70000000-0000-4000-8000-0000000000b5'), tests.uid('u-officer'), 'the inviter is recorded on the request');

-- purge
insert into public.signup_drafts (member_type, first_name, last_name, birth_date, chapter_id, dem_id, email, phone, password_hash, consents, email_code_hash, phone_code_hash, expires_at, last_sent_at)
values ('active', 'Old', 'Draft', '2009-01-01', 'c0a00000-0000-4000-8000-000000000001', 'DEM-OLD-1', 'old.draft@example.org', '+359000000960', extensions.crypt('x', extensions.gen_salt('bf', 4)),
        '{"privacy":"1","terms":"1"}', '\x01', '\x02', '2026-05-29T00:00:00Z', '2026-05-28T00:00:00Z');
insert into public.rate_limits (key, window_start, hits) values (repeat('a', 64), '2026-05-20T00:00:00Z', 3);
select is((tests.rows_as('service', 'select public.purge_expired_accounts_data() as r') -> 0 -> 'r' ->> 'drafts')::int >= 1, true, 'purge deletes drafts expired for more than a day');
select is((select count(*)::int from public.rate_limits where key = repeat('a', 64)), 0, 'purge deletes stale rate-limit counters');
-- privileges
select is((select count(*)::int from unnest(array[
  'select public.signup_start(''{}''::jsonb, null, ''\x01''::bytea, ''\x01''::bytea)', 'select public.signup_resend(gen_random_uuid(), ''\x01''::bytea, ''\x01''::bytea)',
  'select public.signup_verify(gen_random_uuid(), ''\x01''::bytea, ''\x01''::bytea)', 'select public.signup_finalize(gen_random_uuid(), gen_random_uuid())',
  'select public.purge_expired_accounts_data()']) q where tests.throws_code('anon', q, '42501') and tests.throws_code('u-officer', q, '42501') and tests.throws_code('u-admin', q, '42501')), 5,
  'each service-only function fails with a privilege error for anon and for authenticated (even the system administrator)');

select * from finish();
rollback;
