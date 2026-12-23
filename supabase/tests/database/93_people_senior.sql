-- People registry (M2d.1): the senior job. It promotes an active member at exactly 21 on the Europe/Sofia date, never touches roles,
-- status, chapter or consents, is idempotent, writes one audit row per promoted member with a null actor, queues one congratulation
-- e-mail per promoted member (none for an unclaimed person) and leaves the audit chain clean.
begin;
select plan(27);

create function pg_temp.mk(k text, birth date, p_type text default 'active') returns uuid language plpgsql as $$
begin
  insert into auth.users (id, email) values (tests.uid(k), k || '@example.org');
  insert into public.members (user_id, username, first_name_en, first_name_bg, last_name_en, last_name_bg, display_name_en, display_name_bg,
                              member_type, status, chapter_id, is_fictional, language)
  values (tests.uid(k), k, 'Sen', 'Сен', initcap(k), 'Тест', 'Sen ' || k, 'Сен ' || k, p_type, 'active', 'c0a00000-0000-4000-8000-000000000001', true, 'en');
  insert into public.member_private (user_id, email, phone, birth_date) values (tests.uid(k), k || '@example.org', '+3590000007' || lpad((abs(hashtext(k)) % 100)::text, 2, '0'), birth);
  return tests.uid(k);
end $$;
alter table public.members disable trigger require_audit;
alter table public.member_private disable trigger require_audit;
alter table public.role_assignments disable trigger require_audit;

-- turning 21 on 2026-12-22 (Sofia)
select pg_temp.mk('s-due', '2005-12-22');
select pg_temp.mk('s-tomorrow', '2005-12-23');
select pg_temp.mk('s-old', '1990-01-01');
select pg_temp.mk('s-advisor', '1980-01-01', 'advisor');
select pg_temp.mk('s-mc', '2004-06-06');
insert into public.role_assignments (user_id, role, scope_level, chapter_ids, source)
values (tests.uid('s-mc'), 'ch_mc', 'chapter', array['c0a00000-0000-4000-8000-000000000001'::uuid], 'manual');
insert into public.member_consents (user_id, kind, version, granted, accepted_at) values (tests.uid('s-due'), 'privacy', '2026-09', true, now());
insert into public.person_records (id, import_key, first_name_en, last_name_en, member_type, chapter_id, source, birth_date, is_fictional) values
  (tests.uid('p-due'), 'sen-p-due', 'Un', 'Claimed', 'active', 'c0a00000-0000-4000-8000-000000000001', 'manual', '2005-12-22', true),
  (tests.uid('p-young'), 'sen-p-young', 'Un', 'Young', 'active', 'c0a00000-0000-4000-8000-000000000001', 'manual', '2005-12-23', true),
  (tests.uid('p-major'), 'sen-p-major', 'Un', 'Major', 'active', 'c0a00000-0000-4000-8000-000000000001', 'manual', null, true);
update public.person_records set majority_on = '2023-12-22' where id = tests.uid('p-major');
create temp table before as select
  (select count(*) from public.role_assignments where user_id = tests.uid('s-mc') and ended_at is null) as roles,
  (select count(*) from public.member_consents where user_id = tests.uid('s-due')) as consents,
  (select count(*) from public.email_outbox where key = 'peopleDb.notifications.seniorCongrats') as mails;
create temp table audit_mark as select coalesce(max(seq), 0) as seq from public.audit_log;

-- one minute before the Sofia date of the 22nd: Sofia is UTC+2, so 21:59 UTC on the 21st is 23:59 on the 21st
select tests.set_now('2026-12-21 21:59:00+00');
select is(tests.rows_as('service', 'select public.service_senior_transition_run() as r') -> 0 -> 'r', '{"promotedMembers":2,"promotedPeople":0}'::jsonb, 'a minute before the birthday in Sofia only the two already over 21 are promoted (s-mc and s-old)');
select is((select member_type from public.members where user_id = tests.uid('s-due')), 'active', 'the member turning 21 tomorrow is still active');
-- exactly at midnight in Sofia
select tests.set_now('2026-12-21 22:00:00+00');
create temp table run1 as select tests.rows_as('service', 'select public.service_senior_transition_run() as r') -> 0 -> 'r' as r;
select is((select r from run1), '{"promotedMembers":1,"promotedPeople":2}'::jsonb, 'at midnight in Sofia the member turning 21 and two unclaimed people are promoted');
select is((select member_type from public.members where user_id = tests.uid('s-due')), 'senior', 'the member turning 21 is a senior');
select is((select member_type from public.members where user_id = tests.uid('s-mc')), 'senior', 'so is the Master Councilor aged 22');
select is((select member_type from public.members where user_id = tests.uid('s-tomorrow')), 'active', 'the member turning 21 the next day is not');
select is((select member_type from public.members where user_id = tests.uid('s-advisor')), 'advisor', 'an advisor is never touched');
select is((select member_type from public.person_records where id = tests.uid('p-due')), 'senior', 'an unclaimed person of 21 is promoted');
select is((select member_type from public.person_records where id = tests.uid('p-young')), 'active', 'an unclaimed person of 20 is not');
select is((select member_type from public.person_records where id = tests.uid('p-major')), 'senior', 'an unclaimed person with only a majority date is promoted three years after it');
select is((select count(*) from public.role_assignments where user_id = tests.uid('s-mc') and ended_at is null), (select roles from before), 'the Master Councilor keeps the office');
select is((select role from public.role_assignments where user_id = tests.uid('s-mc') and ended_at is null), 'ch_mc', 'with the same role');
select is((select status || '/' || chapter_id::text from public.members where user_id = tests.uid('s-due')), 'active/c0a00000-0000-4000-8000-000000000001', 'status and chapter are unchanged');
select is((select count(*) from public.member_consents where user_id = tests.uid('s-due')), (select consents from before), 'consents are unchanged');
select is((select count(*)::int from public.audit_log l where l.seq > (select seq from audit_mark) and l.action = 'member.promoted_senior' and l.actor_id is null), 5, 'one audit row per promoted member and per promoted person record, with a null actor');
select is((select count(*)::int from public.audit_log l where l.seq > (select seq from audit_mark) and l.action = 'member.promoted_senior' and l.entity_type = 'member'), 3, 'entity type member');
select is((select count(*)::int from public.audit_log l where l.seq > (select seq from audit_mark) and l.action = 'member.promoted_senior' and l.entity_type = 'person'), 2, 'and one row per person record promoted without an account (entity type person)');
select is((select array_agg(l.entity_id order by l.entity_id) from public.audit_log l where l.seq > (select seq from audit_mark) and l.action = 'member.promoted_senior' and l.entity_type = 'person'),
          (select array_agg(x::text order by x::text) from unnest(array[tests.uid('p-due'), tests.uid('p-major')]) x), 'those rows carry the person record ids');
select is((select bool_and(l.metadata = '{"count":1}'::jsonb and l.summary -> 'params' = '{}'::jsonb) from public.audit_log l where l.seq > (select seq from audit_mark) and l.action = 'member.promoted_senior' and l.entity_type = 'person'), true, 'with counts-only metadata and no name');
select is((select count(*) - (select mails from before) from public.email_outbox where key = 'peopleDb.notifications.seniorCongrats'), 3::bigint, 'one congratulation e-mail per promoted member, none for a person without an account');
select is((select params ->> 'link' from public.email_outbox where key = 'peopleDb.notifications.seniorCongrats' and user_id = tests.uid('s-due')), '/helpdesk?new=1&subject=advisor', 'it carries the helpdesk link');
select is((select params::text ~ '(example.org|Due|Тест)' from public.email_outbox where key = 'peopleDb.notifications.seniorCongrats' and user_id = tests.uid('s-due')), false, 'the e-mail holds the first name only');

-- idempotent
create temp table run2 as select tests.rows_as('service', 'select public.service_senior_transition_run() as r') -> 0 -> 'r' as r;
select is((select r from run2), '{"promotedMembers":0,"promotedPeople":0}'::jsonb, 'a second run changes nothing');
select is((select count(*) - (select mails from before) from public.email_outbox where key = 'peopleDb.notifications.seniorCongrats'), 3::bigint, 'and sends no second e-mail');
select is(internal.audit_verify(), null, 'the audit chain stays clean');
select ok(pg_get_functiondef('internal.senior_transition_run(timestamptz)'::regprocedure) ~ 'for update of mm skip locked', 'members are locked with skip locked');
select ok(tests.throws_code('u-admin', 'select public.service_senior_transition_run()', '42501') and tests.throws_code('anon', 'select public.service_senior_transition_run()', '42501'), 'only the service role can run the job');

select * from finish();
rollback;
