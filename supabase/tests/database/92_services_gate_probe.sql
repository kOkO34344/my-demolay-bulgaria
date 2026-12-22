-- Services (M4b.1): the invitation lookups, the member lookups, the orphan listing and the staging gate probe.
begin;
select plan(26);
select tests.set_now('2026-06-01T00:00:00Z');

create function pg_temp.one(q text) returns jsonb language sql as $$
  select tests.rows_as('service', 'select ' || q || ' as r') -> 0 -> 'r'
$$;

-- invitation address
select is(pg_temp.one('public.service_invitation_email(''seed-token-pending'')') #>> '{}', 'pending.invitee@example.org', 'a usable token gives the invitation address');
select is(pg_temp.one('public.service_invitation_email(''  seed-token-pending '')') #>> '{}', 'pending.invitee@example.org', 'padding is ignored, like signup_start');
update public.invitations set email = 'Mixed.Case@example.org' where id = '70000000-0000-4000-8000-000000000001';
select is(pg_temp.one('public.service_invitation_email(''seed-token-pending'')') #>> '{}', 'mixed.case@example.org', 'lower case, as signup_start stores it');
select is(pg_temp.one('public.service_invitation_email(''seed-token-expired'')'), 'null'::jsonb, 'an expired token gives nothing');
select is(pg_temp.one('public.service_invitation_email(''seed-token-revoked'')'), 'null'::jsonb, 'a revoked token gives nothing');
select is(pg_temp.one('public.service_invitation_email(''seed-token-accepted'')'), 'null'::jsonb, 'a used token gives nothing');
select is(pg_temp.one('public.service_invitation_email(''wrong'')'), 'null'::jsonb, 'a wrong token gives nothing');

-- invitation by id
create temp table g on commit drop as select pg_temp.one('public.service_invitation_get(''70000000-0000-4000-8000-000000000001'', ''seed-token-pending'')') as r;
select is(tests.keys((select r from g)), array['chapterId', 'chapterName', 'email', 'expiresAt', 'id', 'invitedBy', 'inviterName', 'status', 'tokenOk'], 'the shape');
select is((select (r ->> 'tokenOk') || ' ' || (r ->> 'status') || ' ' || (r ->> 'invitedBy') from g), 'true pending ' || tests.uid('u-officer')::text, 'right token, pending, inviter');
select is((select tests.keys(r -> 'chapterName') from g), array['bg', 'en'], 'the chapter name in both languages');
select is(pg_temp.one('public.service_invitation_get(''70000000-0000-4000-8000-000000000001'', ''other'')') ->> 'tokenOk', 'false', 'a wrong token');
select is(pg_temp.one('public.service_invitation_get(''70000000-0000-4000-8000-000000000001'', null)') ->> 'tokenOk', 'false', 'no token');
select is(pg_temp.one('public.service_invitation_get(''70000000-0000-4000-8000-000000000005'', ''seed-token-expired'')') ->> 'status', 'expired', 'a lapsed invitation is expired');
select is(pg_temp.one('public.service_invitation_get(''99999999-9999-4999-8999-999999999999'', ''x'')'), 'null'::jsonb, 'an unknown id gives null');

-- members
select is(pg_temp.one(format('public.service_member_exists(%L)', tests.uid('u-member'))), 'true'::jsonb, 'an existing member');
select is(pg_temp.one('public.service_member_exists(''99999999-9999-4999-8999-999999999999'')'), 'false'::jsonb, 'an unknown id');
select is((pg_temp.one(format('public.service_member_language(%L)', tests.uid('u-parent'))) #>> '{}') || ' ' ||
          (pg_temp.one('public.service_member_language(''99999999-9999-4999-8999-999999999999'')') #>> '{}'), 'en bg', 'the language, bg by default');

-- orphan auth users
insert into auth.users (id, email, raw_app_meta_data, created_at) values
  ('92000000-0000-4000-8000-0000000000a1', 'orphan.old@example.org', '{"created_by":"signup"}', internal.now() - interval '2 hours'),
  ('92000000-0000-4000-8000-0000000000a2', 'orphan.young@example.org', '{"created_by":"signup"}', internal.now() - interval '10 minutes'),
  ('92000000-0000-4000-8000-0000000000a3', 'orphan.other@example.org', '{"created_by":"admin"}', internal.now() - interval '2 hours');
update auth.users set raw_app_meta_data = '{"created_by":"signup"}', created_at = internal.now() - interval '2 hours' where id = tests.uid('u-member');
select is((select array_agg(e ->> 'n') from jsonb_array_elements(tests.rows_as('service', 'select n from public.service_orphan_auth_user_ids() n')) e),
  array['92000000-0000-4000-8000-0000000000a1'], 'only old signup users without a member row');

-- the gate probe
insert into auth.sessions (id, user_id) values (gen_random_uuid(), tests.uid('u-member'));
insert into auth.refresh_tokens (token, user_id) values ('t92-token', tests.uid('u-member')::text);
update auth.users set banned_until = '2030-01-01T00:00:00Z' where id = tests.uid('u-member');
create temp table p1 on commit drop as select pg_temp.one(format('public.service_gate_probe(%L)', tests.uid('u-member'))) as r;
select is((select r from p1), '{"memberStatus":"active","bannedUntil":"2030-01-01T00:00:00.000Z","sessions":1,"refreshTokens":1}'::jsonb, 'status, ban and session counts');
select is(pg_temp.one(format('public.service_gate_probe(%L)', tests.uid('u-s11'))) ->> 'memberStatus', 'pending', 'a pending member');
select is(pg_temp.one('public.service_gate_probe(''99999999-9999-4999-8999-999999999999'')'), '{"memberStatus":null,"bannedUntil":null,"sessions":0,"refreshTokens":0}'::jsonb, 'an unknown id');

alter table tests.sink_messages rename to sink_messages_gone;
select ok(tests.throws_code('service', format('select public.service_gate_probe(%L)', tests.uid('u-member')), 'PT403'), 'refused without the sink table');
alter table tests.sink_messages_gone rename to sink_messages;
select lives_ok(format('select tests.rows_as(''service'', %L)', format('select public.service_gate_probe(%L)', tests.uid('u-member'))), 'allowed again with it');
delete from internal.settings where key = 'env';
select ok(tests.throws_code('service', format('select public.service_gate_probe(%L)', tests.uid('u-member')), 'PT403'), 'refused without the env settings row');
insert into internal.settings (key, value) values ('env', 'prod');
select ok(tests.throws_code('service', format('select public.service_gate_probe(%L)', tests.uid('u-member')), 'PT403'), 'refused when env is not test');
select ok(tests.throws_code('u-admin', format('select public.service_gate_probe(%L)', tests.uid('u-member')), '42501'), 'never callable by a person');

select * from finish();
rollback;
