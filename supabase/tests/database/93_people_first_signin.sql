-- People registry, first sign-in questions (owner amendments of 23 December 2026): the import carries the flags and allows a
-- person without a chapter; a flagged person is asked for a chapter and a birth date, idempotently and for their own record only;
-- an inactive person's account is suspended on approval; at-large holds advisors only (import, person_update, trigger); the
-- parent sees the children with the consent flag, a pending parent too; enrichment_list names the person record.
begin;
select plan(44);
select tests.set_now('2026-12-23 09:00:00+00');


create function pg_temp.err(q text, p text default 'service') returns text language plpgsql as $$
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
  return 'ok';
end $$;
create function pg_temp.call(p text, q text) returns jsonb language sql as $$
  select tests.rows_as(p, 'select ' || q || ' as r') -> 0 -> 'r'
$$;
create function pg_temp.pl(tok text, k text, over jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('memberType', 'advisor', 'firstName', 'Hacker', 'lastName', 'Form', 'birthDate', '2001-01-01',
    'chapterId', 'c0a00000-0000-4000-8000-000000000002', 'demId', 'FORM-ID', 'email', 'own-' || k || '@example.org',
    'phone', '+359' || lpad((abs(hashtext(k)) % 1000000000)::text, 9, '0'), 'password', 'Str0ng!Passw0rd', 'invitationToken', tok,
    'consents', jsonb_build_object('privacy', true, 'terms', true, 'photo', true),
    'consentVersions', jsonb_build_object('privacy', '2027-01', 'terms', '2027-01', 'photo', '2027-01')) || over
$$;
create function pg_temp.start_sql(pl jsonb, ip text default '10.9.0.1') returns text language sql as $$
  select format('select public.signup_start(%L::jsonb, %L, %L::bytea, %L::bytea)', pl, ip, '\xe1', '\xb1')
$$;
create function pg_temp.draft(pl jsonb, ip text) returns uuid language sql as $$
  select (tests.rows_as('service', pg_temp.start_sql(pl, ip) || ' as r') -> 0 -> 'r' ->> 'signupId')::uuid
$$;
create function pg_temp.finish(p_id uuid, p_uid uuid, p_email text) returns jsonb language plpgsql as $$
begin
  insert into auth.users (id, email) values (p_uid, p_email);
  perform tests.rows_as('service', format('select public.signup_verify(%L, %L::bytea, %L::bytea) as r', p_id, '\xe1', '\xb1'));
  return tests.rows_as('service', format('select public.signup_finalize(%L, %L) as r', p_id, p_uid)) -> 0 -> 'r';
end $$;
create function pg_temp.person(k text, birth date, over jsonb default '{}') returns uuid language plpgsql as $$
begin
  insert into public.person_records (id, import_key, first_name_en, last_name_en, first_name_bg, last_name_bg, member_type, chapter_id, source, dem_id, email, birth_date,
                                     rollout_wave, is_fictional, di_status, needs_chapter, needs_birth_date_confirm)
  values (tests.uid(k), k, 'Claim', initcap(k), 'Клейм', 'Тест', coalesce(over ->> 'memberType', 'active'),
          coalesce((over ->> 'chapterId')::uuid, 'c0a00000-0000-4000-8000-000000000001'), 'manual',
          'CL-' || upper(left(k, 12)), k || '@example.org', birth, 2, true, over ->> 'diStatus',
          coalesce((over ->> 'needsChapter')::boolean, false), coalesce((over ->> 'needsBirth')::boolean, false));
  return tests.uid(k);
end $$;
create function pg_temp.imp(p jsonb) returns jsonb language sql as $$
  select tests.rows_as('service', format('select public.service_person_import(%L::jsonb, %L::uuid) as r', p, tests.uid('u-admin'))) -> 0 -> 'r'
$$;
create function pg_temp.entry(key text, hash text, over jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('core', jsonb_build_object('importKey', key, 'demId', 'DEM-F-' || key, 'firstNameEn', 'Fir', 'lastNameEn', 'St' || key,
    'memberType', 'active', 'diStatus', 'Active', 'chapterCode', '066033', 'source', 'ledger', 'isFictional', true) || over,
    'restricted', '{}'::jsonb, 'extraColumns', '{}'::jsonb, 'sourceHash', hash)
$$;
alter table public.registry_chapter_codes disable trigger require_audit;
insert into public.registry_chapter_codes (code, chapter_id) values ('066033', 'c0a00000-0000-4000-8000-000000000001') on conflict (code) do nothing;
alter table public.members disable trigger require_audit;
alter table public.member_private disable trigger require_audit;

-- import ---------------------------------------------------------------------------------------------------------------------
select is(pg_temp.imp(jsonb_build_object('people', jsonb_build_array(
  pg_temp.entry('nc1', repeat('a', 64), '{"chapterCode":null,"needsChapter":true,"needsBirthDateConfirm":true}'),
  pg_temp.entry('adv1', repeat('b', 64), '{"chapterCode":"066999","memberType":"advisor"}')))), '{"created":2,"updated":0,"unchanged":0}'::jsonb, 'a person with no chapter and an advisor at large are imported');
select is((select c.kind || '/' || p.needs_chapter || '/' || p.needs_birth_date_confirm || '/' || coalesce(p.chapter_code, '-') from public.person_records p join public.chapters c on c.id = p.chapter_id where p.import_key = 'nc1'),
  'national_staff/true/true/-', 'the person waits in the holding chapter with both flags');
select is((select needs_chapter::text || p.needs_birth_date_confirm::text from public.person_records p where p.import_key = 'adv1'), 'falsefalse', 'an ordinary person carries no flag');
select is(pg_temp.err(format('select public.service_person_import(%L::jsonb, %L::uuid)', jsonb_build_object('people', jsonb_build_array(pg_temp.entry('nc2', repeat('c', 64), '{"chapterCode":null}'))), tests.uid('u-admin'))),
  'PT422|peopleDb.errors.unknownChapterCode', 'no chapter and no flag is still refused');
select is(pg_temp.err(format('select public.service_person_import(%L::jsonb, %L::uuid)', jsonb_build_object('people', jsonb_build_array(pg_temp.entry('al1', repeat('d', 64), '{"chapterCode":"066999"}'))), tests.uid('u-admin'))),
  'PT422|peopleDb.errors.atLargeAdvisorsOnly', 'an active member at large aborts the import');
select is((select count(*)::int from public.person_records where import_key = 'al1'), 0, 'the refused person was not written');

-- at large: advisors only ------------------------------------------------------------------------------------------------------
select throws_ok(format($$ update public.person_records set member_type = 'active' where id = %L $$, (select id from public.person_records where import_key = 'adv1')),
  'PT422', 'peopleDb.errors.atLargeAdvisorsOnly', 'the trigger refuses an active member at large');
select throws_ok(format($$ update public.person_records set chapter_id = (select chapter_id from public.registry_chapter_codes where code = '066999') where import_key = 'nc1' $$),
  'PT422', 'peopleDb.errors.atLargeAdvisorsOnly', 'the trigger refuses moving a non-advisor to the at-large chapter');
select is(pg_temp.err(format('select public.person_update(%L, %L::jsonb)', (select id from public.person_records where import_key = 'nc1'),
  jsonb_build_object('chapterId', (select chapter_id from public.registry_chapter_codes where code = '066999'))), 'u-admin'),
  'PT422|peopleDb.errors.atLargeAdvisorsOnly', 'the admin edit path refuses it too');
select is(pg_temp.call('u-admin', format('public.person_update(%L, %L::jsonb)', (select id from public.person_records where import_key = 'nc1'),
  jsonb_build_object('chapterId', 'c0a00000-0000-4000-8000-000000000002'))) ->> 'confirmFields', '["birthDate"]', 'an administrator who sets a chapter clears that question only');
update public.person_records set chapter_id = (select chapter_id from public.registry_chapter_codes where code = '066000'), needs_chapter = true where import_key = 'nc1';

-- the claim of a flagged person --------------------------------------------------------------------------------------------------
select pg_temp.person('flag', '2005-05-05', '{"needsChapter":true,"needsBirth":true}');
update public.person_records set chapter_id = (select chapter_id from public.registry_chapter_codes where code = '066000') where id = tests.uid('flag');
select pg_temp.person('inact', '2005-06-06', '{"diStatus":" INACTIVE "}');
select pg_temp.person('plain', '2005-07-07', '{"diStatus":"Active"}');
select pg_temp.person('teen', '2010-06-06');
create temp table audit_mark as select coalesce(max(seq), 0) as seq from public.audit_log;
create temp table batch as select tests.rows_as('service', format('select public.service_wave_claim_batch(2::smallint, %L::uuid) as r', tests.uid('u-admin'))) -> 0 -> 'r' as r;
create function pg_temp.audit_since(a text) returns int language sql as $$
  select count(*)::int from public.audit_log l where l.seq > (select seq from audit_mark) and l.action = a
$$;
create function pg_temp.tok(k text) returns text language sql as $$
  select x ->> 'token' from batch, jsonb_array_elements(r) x where x ->> 'personId' = tests.uid(k)::text
$$;
create function pg_temp.ptok(p_email text) returns text language sql as $$
  select substring(params ->> 'link' from '/invite/(.*)$') from public.email_outbox where to_email = p_email and key = 'peopleDb.notifications.parentInvite' order by id desc limit 1
$$;
select is(pg_temp.finish(pg_temp.draft(pg_temp.pl(pg_temp.tok('flag'), 'flag'), '10.6.1.1'), tests.uid('c-flag'), 'own-flag@example.org'), '{"status":"active"}'::jsonb, 'the flagged person is claimed and active');
select is((select m.chapter_id from public.members m where m.user_id = tests.uid('c-flag')), (select chapter_id from public.registry_chapter_codes where code = '066000'), 'the account sits in the holding chapter');
select is(pg_temp.call('c-flag', 'public.claim_mine()') -> 'confirmFields', '["chapter","birthDate"]'::jsonb, 'claim_mine lists both questions');
select is(jsonb_array_length(pg_temp.call('c-flag', 'public.claim_chapter_options()')) > 0, true, 'the active chapters are offered');
select is(pg_temp.call('u-member', 'public.claim_chapter_options()'), '[]'::jsonb, 'a person with no open question is offered nothing');
select is(pg_temp.err('select public.claim_chapter_pick(''c0a00000-0000-4000-8000-0000000000ff'')', 'c-flag'), 'PT422|validation.selectOption', 'an unknown chapter is refused');
select is(pg_temp.err(format('select public.claim_chapter_pick(%L)', (select chapter_id from public.registry_chapter_codes where code = '066999')), 'c-flag'), 'PT422|validation.selectOption', 'a hidden chapter is refused');
select is(pg_temp.err(format('select public.claim_chapter_pick(%L)', 'c0a00000-0000-4000-8000-000000000002'), 'u-member'), 'PT404|dbCore.errors.notFound', 'a person with no record cannot pick');
select is(pg_temp.err(format('select public.claim_chapter_pick(%L)', 'c0a00000-0000-4000-8000-000000000002'), 'anon'), '42501|permission denied for function claim_chapter_pick', 'anon cannot execute the pick');
select is(pg_temp.call('c-flag', format('public.claim_chapter_pick(%L, %L)', 'c0a00000-0000-4000-8000-000000000002', tests.uid('rq-1'))) -> 'confirmFields', '["birthDate"]'::jsonb, 'picking clears the chapter question');
select is((select m.chapter_id || '/' || p.chapter_id from public.members m join public.person_records p on p.claimed_user_id = m.user_id where m.user_id = tests.uid('c-flag')),
  'c0a00000-0000-4000-8000-000000000002/c0a00000-0000-4000-8000-000000000002', 'the account and the record move together');
select is(pg_temp.call('c-flag', format('public.claim_chapter_pick(%L, %L)', 'c0a00000-0000-4000-8000-000000000002', tests.uid('rq-1'))) -> 'confirmFields', '["birthDate"]'::jsonb, 'the same request id replays without error');
select is(pg_temp.audit_since('person.chapter_picked'), 1, 'one audit row for the pick');
select is(pg_temp.err(format('select public.claim_chapter_pick(%L)', 'c0a00000-0000-4000-8000-000000000001'), 'c-flag'), 'PT409|peopleDb.errors.nothingToConfirm', 'a second pick with a new request is refused');
select is(pg_temp.err('select public.claim_birth_date_confirm(''not a date'')', 'c-flag'), 'PT422|validation.invalidDate', 'an invalid date is refused');
select is(pg_temp.err('select public.claim_birth_date_confirm(''2020-01-01'')', 'c-flag'), 'PT422|signup.errors.tooYoung', 'a date under the minimum age is refused');
select is(pg_temp.err('select public.claim_birth_date_confirm(''2012-01-01'')', 'c-flag'), 'PT409|peopleDb.errors.birthDateNeedsAdmin', 'a date that makes an adult a minor is refused');
select is(pg_temp.call('c-flag', format('public.claim_birth_date_confirm(%L, %L)', '2005-05-06', tests.uid('rq-2'))) -> 'confirmFields', '[]'::jsonb, 'a corrected date clears the question');
select is((select mp.birth_date::text || '/' || p.birth_date::text || '/' || p.birth_date_self_declared from public.member_private mp join public.person_records p on p.claimed_user_id = mp.user_id where mp.user_id = tests.uid('c-flag')),
  '2005-05-06/2005-05-06/true', 'both copies hold the corrected date');
select is(pg_temp.call('c-flag', format('public.claim_birth_date_confirm(%L, %L)', '2005-05-06', tests.uid('rq-2'))) -> 'confirmFields', '[]'::jsonb, 'the same request id replays');
select is(pg_temp.audit_since('person.birth_date_confirmed'), 1, 'one audit row for the date');
select is((select (metadata ->> 'changed') from public.audit_log where action = 'person.birth_date_confirmed' and seq > (select seq from audit_mark)), 'true', 'the audit row says changed, not the date');
select is((select count(*)::int from public.audit_log l where l.seq > (select seq from audit_mark) and l.action in ('person.chapter_picked', 'person.birth_date_confirmed') and l.metadata::text ~ '2005'), 0, 'no audit row holds the date');

-- inactive people --------------------------------------------------------------------------------------------------------------
select is(pg_temp.finish(pg_temp.draft(pg_temp.pl(pg_temp.tok('inact'), 'inact'), '10.6.1.2'), tests.uid('c-inact'), 'own-inact@example.org'), '{"status":"active"}'::jsonb, 'the inactive person is approved as usual');
select is((select status from public.members where user_id = tests.uid('c-inact')), 'suspended', 'and the account is suspended (case-insensitive, trimmed)');
select is((select to_status || '/' || reason from public.member_status_events where user_id = tests.uid('c-inact') order by at desc, created_at desc limit 1), 'suspended/inactive_in_registry', 'the status history says why');
select is(pg_temp.err('select public.claim_mine()', 'c-inact'), 'PT403|dbCore.errors.forbidden', 'a suspended account is locked out of the app');
select pg_temp.finish(pg_temp.draft(pg_temp.pl(pg_temp.tok('plain'), 'plain'), '10.6.1.3'), tests.uid('c-plain'), 'own-plain@example.org');
select is((select status from public.members where user_id = tests.uid('c-plain')), 'active', 'an active person stays active');

-- the parent sees the child with the consent flag --------------------------------------------------------------------------------
select pg_temp.finish(pg_temp.draft(pg_temp.pl(pg_temp.tok('teen'), 'teen', '{"parentEmail":"parent-t@example.org"}'), '10.6.1.4'), tests.uid('c-teen'), 'own-teen@example.org');
select pg_temp.finish(pg_temp.draft(pg_temp.pl(pg_temp.ptok('parent-t@example.org'), 'par-t', '{"birthDate":"1980-02-02"}'), '10.6.1.5'), tests.uid('p-t'), 'par-t@example.org');
select is((select status from public.members where user_id = tests.uid('p-t')), 'pending', 'the parent still waits for approval');
select is(pg_temp.call('p-t', 'public.my_parent_children()') -> 0 ->> 'id', tests.uid('c-teen')::text, 'a pending parent sees the child');
select is(pg_temp.call('p-t', 'public.my_parent_children()') -> 0 ->> 'parentConsent', 'not_needed', 'a 16-year-old needs no parent consent');
select is((pg_temp.call('p-t', 'public.my_parent_children()'))::text ~ '(2010|birth|chapter|@)', false, 'no birth date, chapter or contact is exposed');
select is(pg_temp.call('u-member', 'public.my_parent_children()'), '[]'::jsonb, 'a non-parent sees nothing');

-- enrichment_list names the person record ----------------------------------------------------------------------------------------
select pg_temp.call('c-plain', 'public.enrichment_submit(jsonb_build_object(''interestsText'', repeat(''x'', 60)))');
select is((select x ->> 'personId' from jsonb_array_elements(pg_temp.call('u-admin', 'public.enrichment_list(''{}'')') -> 'items') x where x ->> 'userId' = tests.uid('c-plain')::text),
  (select id::text from public.person_records where claimed_user_id = tests.uid('c-plain')), 'the entry carries the id of the claimed person record');

select * from finish();
rollback;
