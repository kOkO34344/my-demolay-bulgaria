-- Email code only at launch (M2d, DECISIONS 2026-12-23): the phone_verification switch in internal.settings.
-- OFF (no row): the phone code is not asked for, a phone is saved unverified. ON: today's behaviour.
begin;
select plan(30);
select tests.set_now('2026-12-23T09:00:00Z');

create function pg_temp.pl(over jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('memberType', 'active', 'firstName', 'Test', 'lastName', 'Applicant', 'birthDate', '2009-03-03',
    'chapterId', 'c0a00000-0000-4000-8000-000000000001', 'demId', 'DEM-T-0001', 'email', 'applicant@example.org', 'phone', '+359000000911',
    'password', 'Str0ng!Passw0rd', 'consents', jsonb_build_object('privacy', true, 'terms', true, 'photo', true),
    'consentVersions', jsonb_build_object('privacy', '2026-09', 'terms', '2026-09', 'photo', '2026-09')) || over
$$;
create function pg_temp.start(pl jsonb, ip text) returns uuid language sql as $$
  select (tests.rows_as('service', format('select public.signup_start(%L::jsonb, %L, %L::bytea, %L::bytea) as r', pl, ip, '\xe1', '\xb1')) -> 0 -> 'r' ->> 'signupId')::uuid
$$;
create function pg_temp.verify(p_id uuid, p_email bytea, p_phone bytea) returns jsonb language sql as $$
  select tests.rows_as('service', format('select public.signup_verify(%L, %L::bytea, %L::bytea) as r', p_id, p_email, p_phone)) -> 0 -> 'r'
$$;
create function pg_temp.finalize(p_id uuid, p_uid uuid, p_email text) returns jsonb language plpgsql as $$
begin
  insert into auth.users (id, email) values (p_uid, p_email);
  return tests.rows_as('service', format('select public.signup_finalize(%L, %L) as r', p_id, p_uid)) -> 0 -> 'r';
end $$;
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

-- A claimed person record without a stored phone, for claim_confirm.
alter table public.member_private disable trigger require_audit;
update public.member_private set phone = null where user_id in (tests.uid('u-member'), tests.uid('u-officer'));
alter table public.member_private enable trigger require_audit;
insert into public.person_records (id, import_key, first_name_en, last_name_en, first_name_bg, last_name_bg, member_type, chapter_id, source, dem_id, email,
                                   birth_date, rollout_wave, is_fictional, claimed_user_id, claim_step)
values (tests.uid('pr-phone'), 'pr-phone', 'Claim', 'Phone', 'Клейм', 'Телефон', 'active', 'c0a00000-0000-4000-8000-000000000001', 'manual', 'CL-PHONE',
        'prphone@example.org', '2005-01-01', 2, true, tests.uid('u-member'), 'confirm'),
       (tests.uid('pr-phone2'), 'pr-phone2', 'Claim', 'Phonetwo', 'Клейм', 'Телефонт', 'active', 'c0a00000-0000-4000-8000-000000000001', 'manual', 'CL-PHONE2',
        'prphone2@example.org', '2005-01-01', 2, true, tests.uid('u-officer'), 'confirm');

-- OFF: no row ------------------------------------------------------------------------------------------------------
select is(internal.phone_verification_on(), false, 'without the row the switch is off');
select is(tests.rows_as('service', 'select public.service_phone_verification() as r') -> 0 -> 'r', 'false'::jsonb, 'the service reads the switch: off');
select ok(tests.throws_code('u-member', $$ select public.service_phone_verification() $$, '42501'), 'a member cannot read the switch function');

create temp table s_off as select pg_temp.start(pg_temp.pl(), '10.9.0.1') as id;
select is((pg_temp.verify((select id from s_off), '\xe1', '\x00')) ->> 'verified', 'true', 'off: the email code alone verifies a signup (the phone hash is ignored)');
select is((pg_temp.verify((select id from s_off), '\xe1', '\x00')) ->> 'verified', 'true', 'off: a second verify of a verified draft stays verified');
select is(pg_temp.finalize((select id from s_off), '70000000-0000-4000-8000-0000000000c1', 'applicant@example.org') ->> 'status', 'pending_verification', 'off: finalize makes a pending member');
select is((select sr.phone_verified_at is null from public.signup_requests sr where sr.user_id = '70000000-0000-4000-8000-0000000000c1'), true, 'off: the request has no phone verification date');
select isnt((select sr.email_verified_at from public.signup_requests sr where sr.user_id = '70000000-0000-4000-8000-0000000000c1'), null, 'off: the email is still verified');
select is((select mp.phone from public.member_private mp where mp.user_id = '70000000-0000-4000-8000-0000000000c1'), '+359000000911', 'off: the phone is stored');
select is(tests.rows_as('u-admin', 'select public.verification_list() as r') -> 0 -> 'r' -> 0 ->> 'phoneVerifiedAt', null, 'off: the queue shows no phone date');

select is((pg_temp.verify(pg_temp.start(pg_temp.pl('{"email":"wrong1@example.org","phone":"+359000000912"}'), '10.9.0.2'), '\xe2', '\xb1')) ->> 'field', 'emailCode', 'off: a wrong email code is still refused');

-- off: claim_confirm stores a supplied phone, validated, without a code
select is(pg_temp.err($$ select public.claim_confirm('{"phone":"12"}'::jsonb) $$, 'u-member'), 'PT422:messages.validation.phoneFormat', 'off: claim_confirm refuses a badly formed phone');
select is(tests.rows_as('u-member', $$ select public.claim_confirm('{"phone":"+359 000 000 555"}'::jsonb) as r $$) is not null, true, 'off: claim_confirm accepts a phone without a code');
select is((select phone from public.member_private where user_id = tests.uid('u-member')), '+359000000555', 'off: claim_confirm stored the plain number');

-- off: the profile phone change
select is(tests.rows_as('u-member', $$ select public.member_phone_set('+359 000 000 777') as r $$) -> 0 -> 'r', '{"changed":true}'::jsonb, 'off: member_phone_set saves the number (spaces removed)');
select is((select phone from public.member_private where user_id = tests.uid('u-member')), '+359000000777', 'off: the stored number is the plain one');
select is((select count(*)::int from public.audit_log where action = 'member.phone_changed' and subject_user_id = tests.uid('u-member')), 1, 'off: the change is audited once');
select is((select params -> 'params' ->> 'masked' from (select summary as params from public.audit_log where action = 'member.phone_changed' and subject_user_id = tests.uid('u-member')) x), '***77', 'off: the audit row holds a masked number only');
select is(tests.rows_as('u-member', $$ select public.member_phone_set('+359000000777') as r $$) -> 0 -> 'r', '{"changed":false}'::jsonb, 'off: the same number again changes nothing');
select is(pg_temp.err($$ select public.member_phone_set('0888123456') $$, 'u-member'), 'PT422:messages.validation.phoneFormat', 'off: a number that is not E.164 is refused');
select ok(tests.throws_code('anon', $$ select public.member_phone_set('+359000000778') $$, '42501'), 'off: anon has no grant on member_phone_set');


-- ON ---------------------------------------------------------------------------------------------------------------
insert into internal.settings (key, value) values ('phone_verification', 'on');
select is(internal.phone_verification_on(), true, 'with the row set to on the switch is on');
select is(tests.rows_as('service', 'select public.service_phone_verification() as r') -> 0 -> 'r', 'true'::jsonb, 'the service reads the switch: on');

select is((pg_temp.verify(pg_temp.start(pg_temp.pl('{"email":"on1@example.org","phone":"+359000000913"}'), '10.9.0.3'), '\xe1', '\xb2')) ->> 'field', 'phoneCode', 'on: a wrong phone code is refused and reported on phoneCode');
create temp table s_on as select pg_temp.start(pg_temp.pl('{"email":"on2@example.org","phone":"+359000000914"}'), '10.9.0.4') as id;
select is((pg_temp.verify((select id from s_on), '\xe1', '\xb1')) ->> 'verified', 'true', 'on: both codes verify');
select is(pg_temp.finalize((select id from s_on), '70000000-0000-4000-8000-0000000000c2', 'on2@example.org') ->> 'status', 'pending_verification', 'on: finalize makes a pending member');
select isnt((select sr.phone_verified_at from public.signup_requests sr where sr.user_id = '70000000-0000-4000-8000-0000000000c2'), null, 'on: the request carries the phone verification date');
select is(pg_temp.err($$ select public.member_phone_set('+359000000779') $$, 'u-member'), 'PT403:dbCore.errors.forbidden', 'on: member_phone_set refuses (the change goes through the code)');

-- on: claim_confirm still demands the code first
select is(pg_temp.err($$ select public.claim_confirm('{"phone":"+359000000556"}'::jsonb) $$, 'u-officer'), 'PT409:peopleDb.errors.phoneNeedsVerification', 'on: claim_confirm refuses a phone that was not confirmed with a code');

-- back off: update the row, any other value is off
update internal.settings set value = 'off' where key = 'phone_verification';
select is(internal.phone_verification_on(), false, 'a row with another value is off');

select * from finish();
rollback;
