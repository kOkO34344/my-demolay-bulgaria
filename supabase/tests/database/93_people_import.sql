-- People registry (M2d.1): service_person_import. Create, update, unchanged, claimed people keep their contact data,
-- an unknown chapter code refuses the whole batch, a non-sysadmin actor is refused, extra columns are kept, no member
-- and no role is created, the audit row holds counts only.
begin;
select plan(32);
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
  return 'no error';
end $$;
create function pg_temp.imp(p jsonb, actor text default 'u-admin') returns jsonb language sql as $$
  select tests.rows_as('service', format('select public.service_person_import(%L::jsonb, %L::uuid) as r', p, tests.uid(actor))) -> 0 -> 'r'
$$;
create function pg_temp.entry(key text, hash text, over jsonb default '{}', restricted jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object(
    'core', jsonb_build_object('importKey', key, 'demId', 'DEM-I-' || key, 'firstNameEn', 'Imp', 'lastNameEn', 'Orted' || key,
      'memberType', 'active', 'diStatus', 'Active', 'chapterCode', '066033', 'email', key || '@example.org', 'phone', '+359000000601',
      'source', 'di_csv', 'isFictional', true) || over,
    'restricted', restricted, 'extraColumns', jsonb_build_object('Dual Chapter', 'none', 'Odd Header', key), 'sourceHash', hash)
$$;

-- the five real chapter codes of the script need the chapters; this fixture maps one code to a fixture chapter
alter table public.registry_chapter_codes disable trigger require_audit;
insert into public.registry_chapter_codes (code, chapter_id) values ('066033', 'c0a00000-0000-4000-8000-000000000001') on conflict (code) do nothing;

create temp table audit_mark as select coalesce(max(seq), 0) as seq from public.audit_log;
create temp table counts_before as select (select count(*) from public.members) as members, (select count(*) from public.role_assignments) as roles,
  (select count(*) from auth.users) as users;

create temp table imp1 as select pg_temp.imp(jsonb_build_object('people', jsonb_build_array(
  pg_temp.entry('a1', repeat('a', 64), '{}', '{"beliefAnswer":"Synthetic answer","isMason":false,"sponsorNames":["Sponsor One"],"children":[{"name":"Kid","birthYear":2015}],"parent1Status":"mason"}'),
  pg_temp.entry('a2', repeat('b', 64), '{"chapterCode":"066999","memberType":"advisor","advisorStatus":"Advisor"}')))) as r;
select is((select r from imp1), '{"created":2,"updated":0,"unchanged":0}'::jsonb, 'two people are created');
select is((select count(*)::int from public.person_records where import_key in ('a1', 'a2')), 2, 'two person records exist');
select is((select chapter_id from public.person_records where import_key = 'a1'), 'c0a00000-0000-4000-8000-000000000001'::uuid, 'the chapter code resolves to the chapter');
select is((select c.kind from public.person_records p join public.chapters c on c.id = p.chapter_id where p.import_key = 'a2'), 'at_large', 'the code 066999 resolves to the hidden at-large chapter');
select is((select belief_answer || '|' || coalesce(parent1_status, '') || '|' || sponsor_names[1] from public.person_restricted r join public.person_records p on p.id = r.person_id where p.import_key = 'a1'),
  'Synthetic answer|mason|Sponsor One', 'restricted data is stored');
select is((select extra_columns from public.person_restricted r join public.person_records p on p.id = r.person_id where p.import_key = 'a1'),
  '{"Dual Chapter":"none","Odd Header":"a1"}'::jsonb, 'every unmapped column lands in extra_columns under its header');
select is((select count(*)::int from public.members) + (select count(*)::int from public.role_assignments) + (select count(*)::int from auth.users),
  (select (members + roles + users)::int from counts_before), 'no member, role or account is created');
select is((select count(*)::int from public.audit_log l where l.seq > (select seq from audit_mark) and l.action = 'person.imported'), 1, 'one audit row per call');
select is((select metadata from public.audit_log l where l.seq > (select seq from audit_mark) and l.action = 'person.imported'),
  '{"created":2,"updated":0,"unchanged":0}'::jsonb, 'the audit metadata holds counts only');
select is((select count(*)::int from public.audit_log l where l.seq > (select seq from audit_mark) and l.action = 'person.imported'
            and (l.summary::text || l.metadata::text) ~ '(example[.]org|DEM-I|Orted|[+]3590)'), 0, 'the audit row holds no personal data');
select is((select actor_id from public.audit_log l where l.seq > (select seq from audit_mark) and l.action = 'person.imported'), tests.uid('u-admin'), 'the audit actor is the sysadmin who ran the script');

-- idempotent: equal hash changes nothing and leaves no audit row
create temp table imp2 as select pg_temp.imp(jsonb_build_object('people', jsonb_build_array(pg_temp.entry('a1', repeat('a', 64)), pg_temp.entry('a2', repeat('b', 64))))) as r;
select is((select r from imp2), '{"created":0,"updated":0,"unchanged":2}'::jsonb, 'a re-run with equal hashes is all unchanged');
select is((select count(*)::int from public.audit_log l where l.seq > (select seq from audit_mark) and l.action = 'person.imported'), 1, 'an unchanged run writes no audit row');

-- update: a changed hash updates organisation fields
create temp table imp3 as select pg_temp.imp(jsonb_build_object('people', jsonb_build_array(
  pg_temp.entry('a1', repeat('c', 64), '{"diStatus":"Senior DeMolay","memberType":"senior"}')))) as r;
select is((select r from imp3), '{"created":0,"updated":1,"unchanged":0}'::jsonb, 'a changed hash updates');
select is((select member_type || '|' || di_status from public.person_records where import_key = 'a1'), 'senior|Senior DeMolay', 'the organisation fields changed');
select is((select count(*)::int from public.person_records where import_key = 'a1'), 1, 'still one record for the import key');

-- a person already claimed keeps the account-owned fields
insert into auth.users (id, email) values (tests.uid('claimed-1'), 'claimed1@example.org');
alter table public.members disable trigger require_audit;
alter table public.member_private disable trigger require_audit;
insert into public.members (user_id, username, first_name_en, first_name_bg, last_name_en, last_name_bg, display_name_en, display_name_bg, member_type, status, chapter_id, is_fictional)
values (tests.uid('claimed-1'), 'claimed-1', 'Own', 'Собствено', 'Name', 'Име', 'Own Name', 'Собствено Име', 'active', 'active', 'c0a00000-0000-4000-8000-000000000001', true);
insert into public.member_private (user_id, email, phone, birth_date) values (tests.uid('claimed-1'), 'claimed1@example.org', '+359000000777', '2000-01-01');
update public.person_records set claimed_user_id = tests.uid('claimed-1'), claimed_at = now() where import_key = 'a1';
select is((select claim_state from (select internal.person_claim_state(p) as claim_state from public.person_records p where import_key = 'a1') x), 'claimed', 'the person counts as claimed');
create temp table imp4 as select pg_temp.imp(jsonb_build_object('people', jsonb_build_array(
  pg_temp.entry('a1', repeat('d', 64), '{"firstNameEn":"Changed","email":"changed@example.org","phone":"+359000000999","birthDate":"1990-01-01","city":"Elsewhere","chapterCode":"066000"}',
                '{"beliefAnswer":"Updated answer"}')))) as r;
select is((select r from imp4), '{"created":0,"updated":1,"unchanged":0}'::jsonb, 'the claimed person is updated');
select is((select first_name_en || '|' || coalesce(email::text, '') || '|' || coalesce(phone, '') || '|' || coalesce(birth_date::text, '') || '|' || coalesce(city, 'none') from public.person_records where import_key = 'a1'),
  'Imp|a1@example.org|+359000000601||none', 'names, contacts, address and birth date of a claimed person do not change');
select is((select c.kind from public.person_records p join public.chapters c on c.id = p.chapter_id where p.import_key = 'a1'), 'national_staff', 'the chapter (organisation-owned) changes');
select is((select belief_answer from public.person_restricted r join public.person_records p on p.id = r.person_id where p.import_key = 'a1'), 'Updated answer', 'restricted data changes');
select is((select email::text from public.member_private where user_id = tests.uid('claimed-1')), 'claimed1@example.org', 'the member''s own private row is untouched');

-- refusals write nothing
select is(pg_temp.err(format('select public.service_person_import(%L::jsonb, %L::uuid)', jsonb_build_object('people', jsonb_build_array(
    pg_temp.entry('b1', repeat('e', 64)), pg_temp.entry('b2', repeat('f', 64), '{"chapterCode":"099999"}'))), tests.uid('u-admin'))),
  'PT422|peopleDb.errors.unknownChapterCode', 'an unknown chapter code refuses the whole batch');
select is((select count(*)::int from public.person_records where import_key in ('b1', 'b2')), 0, 'and nothing of the batch is written, not even the valid first person');
select is(pg_temp.err(format('select public.service_person_import(%L::jsonb, %L::uuid)', jsonb_build_object('people', jsonb_build_array(pg_temp.entry('c1', repeat('e', 64)))), tests.uid('u-officer'))),
  'PT403|dbCore.errors.forbidden', 'a chapter secretary as actor is refused');
select is(pg_temp.err(format('select public.service_person_import(%L::jsonb, %L::uuid)', jsonb_build_object('people', jsonb_build_array(pg_temp.entry('c1', repeat('e', 64)))), tests.uid('x-nat-officer'))),
  'PT403|dbCore.errors.forbidden', 'a national secretary as actor is refused (system.manage is the sysadmin''s)');
select is(pg_temp.err(format('select public.service_person_import(%L::jsonb, %L::uuid)', jsonb_build_object('people', jsonb_build_array(pg_temp.entry('c1', repeat('e', 64)))), tests.uid('nobody'))),
  'PT403|dbCore.errors.forbidden', 'an unknown actor is refused');
select is(pg_temp.err(format('select public.service_person_import(%L::jsonb, %L::uuid)', '{"people":[]}', tests.uid('u-admin'))), 'PT422|peopleDb.errors.invalidImport', 'an empty batch is refused');
select is(pg_temp.err(format('select public.service_person_import(%L::jsonb, %L::uuid)', jsonb_build_object('people', jsonb_build_array(pg_temp.entry('c2', 'nothex'))), tests.uid('u-admin'))),
  'PT422|peopleDb.errors.invalidImport', 'a malformed source hash is refused');
select is(pg_temp.err(format('select public.service_person_import(%L::jsonb, %L::uuid)', jsonb_build_object('people', jsonb_build_array(pg_temp.entry('c3', repeat('e', 64), '{"birthDate":"not-a-date"}'))), tests.uid('u-admin'))),
  'PT422|peopleDb.errors.invalidImport', 'a malformed date is refused');
select is((select count(*)::int from public.person_records where import_key like 'c_'), 0, 'no refused person is stored');
select is((select count(*)::int from public.audit_log l where l.seq > (select seq from audit_mark) and l.action = 'person.imported'), 3,
  'the refusals wrote no audit row (the three successful changing runs wrote one each)');

select * from finish();
rollback;
