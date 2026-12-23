-- Phone format (M4a.2): GoTrue keeps a phone as E.164 digits without '+', SQL stores it with '+'. The contact sync
-- trigger (auth.users -> member_private) stores the '+' form, and the same number in the two forms is no change.
begin;
select plan(23);
-- These tests cover the SMS-on contact sync (the switch is off without the row; see 93_people_phone_switch).
insert into internal.settings (key, value) values ('phone_verification', 'on');
select tests.set_now('2026-06-01T00:00:00Z');

create function pg_temp.phone_rows(p_uid uuid) returns int language sql as $$
  select count(*)::int from public.audit_log where action = 'member.phone_changed' and subject_user_id = p_uid
$$;
create function pg_temp.email_rows(p_uid uuid) returns int language sql as $$
  select count(*)::int from public.audit_log where action = 'member.email_changed' and subject_user_id = p_uid
$$;
create function pg_temp.notes(p_uid uuid, p_key text) returns int language sql as $$
  select count(*)::int from public.notifications n where n.user_id = p_uid and n.title ->> 'key' in (p_key, p_key || '.title')
$$;

-- the fixture member of the spec: stored phone +359000000215
create temp table fx on commit drop as
select user_id as uid from public.member_private where phone = '+359000000215';
select is((select count(*)::int from fx), 1, 'the fixture member with the stored phone +359000000215 exists');

-- 1. a confirmed phone from GoTrue (no plus) is stored with the plus
update auth.users set phone = '359000000990', phone_confirmed_at = internal.now() where id = (select uid from fx);
select is((select phone from public.member_private where user_id = (select uid from fx)), '+359000000990', 'a GoTrue phone without + is stored with +');
select is(pg_temp.phone_rows((select uid from fx)), 1, 'the change writes one member.phone_changed audit row');
select is(pg_temp.notes((select uid from fx), 'dbCore.notifications.phoneChanged'), 1, 'the change writes one notification');
select is((select summary -> 'params' ->> 'masked' from public.audit_log where action = 'member.phone_changed' and subject_user_id = (select uid from fx)), '***90', 'the masked audit parameter keeps the last two digits');
select is((select count(*)::int from public.audit_log where summary::text like '%359000000990%' or metadata::text like '%359000000990%'), 0, 'the audit rows hold no raw phone number');

-- 2. the stored number without + together with a confirmed e-mail change: only the e-mail row
create temp table fy on commit drop as
select user_id as uid, phone as stored from public.member_private where user_id = tests.uid('u-s05');
select is((select count(*)::int from fy where stored like '+%'), 1, 'the second fixture member stores its phone with +');
update auth.users set phone = ltrim((select stored from fy), '+'), phone_confirmed_at = internal.now(),
  email = 'phone-format.change@example.org', email_confirmed_at = internal.now() where id = (select uid from fy);
select is((select phone from public.member_private where user_id = (select uid from fy)), (select stored from fy), 'the same number without + leaves the stored phone unchanged');
select is(pg_temp.phone_rows((select uid from fy)), 0, 'the same number in the two forms writes no phone audit row');
select is(pg_temp.notes((select uid from fy), 'dbCore.notifications.phoneChanged'), 0, 'the same number in the two forms writes no phone notification');
select is(pg_temp.email_rows((select uid from fy)), 1, 'the confirmed e-mail change writes its e-mail audit row');
select is((select email::text from public.member_private where user_id = (select uid from fy)), 'phone-format.change@example.org', 'the e-mail change is stored');
select is(pg_temp.notes((select uid from fy), 'dbCore.notifications.emailChanged'), 1, 'the e-mail change writes its notification');

-- 3. a phone that already carries + is stored unchanged
update auth.users set phone = '+359000000991', phone_confirmed_at = internal.now() where id = tests.uid('u-s06');
select is((select phone from public.member_private where user_id = tests.uid('u-s06')), '+359000000991', 'a phone with + is stored as it is');
select is(pg_temp.phone_rows(tests.uid('u-s06')), 1, 'it writes one phone audit row');
update auth.users set phone = '359000000991' where id = tests.uid('u-s06');
select is(pg_temp.phone_rows(tests.uid('u-s06')), 1, 'the same number without + afterwards writes no second row');

-- 4. an unconfirmed phone changes nothing
update auth.users set phone = '359000000993', phone_confirmed_at = null where id = tests.uid('u-s07');
select isnt((select phone from public.member_private where user_id = tests.uid('u-s07')), '+359000000993', 'an unconfirmed phone is not stored');
select is(pg_temp.phone_rows(tests.uid('u-s07')), 0, 'an unconfirmed phone writes no audit row');
select is(pg_temp.notes(tests.uid('u-s07'), 'dbCore.notifications.phoneChanged'), 0, 'an unconfirmed phone writes no notification');

-- 5. a user without a members row is ignored as before
insert into auth.users (id, email) values (tests.uid('x-no-member'), 'x-no-member@example.org');
update auth.users set phone = '359000000994', phone_confirmed_at = internal.now() where id = tests.uid('x-no-member');
select is((select count(*)::int from public.audit_log where subject_user_id = tests.uid('x-no-member')), 0, 'a user without a members row writes no audit row');
select is((select count(*)::int from public.member_private where user_id = tests.uid('x-no-member')), 0, 'and no member_private row appears');

-- the trigger is still a definer function with a pinned search_path, and the commit-time guard is satisfied
select is((select count(*)::int from pg_proc p where p.pronamespace = 'internal'::regnamespace and p.proname = 'sync_member_contact'
            and p.prosecdef and array_to_string(p.proconfig, ',') like '%search_path=""%'), 1, 'sync_member_contact is security definer with search_path pinned');
set constraints all immediate;
select pass('the sync audit rows satisfy the commit-time guard');
set constraints all deferred;

select * from finish();
rollback;
