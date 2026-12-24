-- People registry (M2d.1): who may call what. Every refusal is proved to write nothing (audit rows and data).
-- Readers of person data: sysadmin, exec_director, nat_rep (restricted too) and nat_sec (no restricted data).
begin;
select plan(89);

create function pg_temp.err(p text, q text) returns text language plpgsql as $$
declare v_state text; v_msg text; v_hint text;
begin
  perform tests.as_persona(p);
  begin
    execute q;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text, v_hint = pg_exception_hint;
    perform tests.reset();
    return v_state || '|' || v_msg || '|' || coalesce(v_hint, '');
  end;
  perform tests.reset();
  return 'no error';
end $$;
create function pg_temp.mk(p text, p_role text, p_scope text default 'national') returns uuid language plpgsql as $$
begin
  insert into auth.users (id, email) values (tests.uid(p), p || '@example.org');
  insert into public.members (user_id, username, first_name_en, first_name_bg, last_name_en, last_name_bg, display_name_en, display_name_bg,
                              member_type, status, chapter_id, is_fictional)
  values (tests.uid(p), p, 'Test', 'Тест', p, p, 'Test ' || p, 'Тест ' || p, 'advisor', 'active', 'c0a00000-0000-4000-8000-000000000002', true);
  insert into public.role_assignments (user_id, role, scope_level, source) values (tests.uid(p), p_role, p_scope, 'manual');
  return tests.uid(p);
end $$;

alter table public.members disable trigger require_audit;
alter table public.role_assignments disable trigger require_audit;
select pg_temp.mk('x-exec', 'exec_director');
select pg_temp.mk('x-natrep', 'nat_rep');

insert into public.person_records (id, import_key, first_name_en, last_name_en, member_type, chapter_id, source, dem_id, email, phone, birth_date, is_fictional)
values (tests.uid('pr-1'), 'rls-1', 'Rita', 'Synthetic', 'active', 'c0a00000-0000-4000-8000-000000000001', 'manual', 'DEM-R-0001', 'rita@example.org', '+359000000501', '2007-05-05', true);
insert into public.person_restricted (person_id, belief_answer, is_fictional) values (tests.uid('pr-1'), 'Synthetic belief answer', true);

create temp table audit_mark as select coalesce(max(seq), 0) as seq from public.audit_log;
create function pg_temp.audit_since(a text) returns int language sql as $$
  select count(*)::int from public.audit_log l where l.seq > (select seq from audit_mark) and l.action = a
$$;
create function pg_temp.q(f text) returns text language sql as $$
  select case f
    when 'list' then 'select public.people_list(''{}'')'
    when 'get' then format('select public.person_get(%L)', tests.uid('pr-1'))
    when 'restricted' then format('select public.person_restricted_get(%L)', tests.uid('pr-1'))
    when 'enrich' then 'select public.enrichment_list(''{}'')'
    when 'chapter' then 'select public.chapter_people_list(''c0a00000-0000-4000-8000-000000000001'')'
    when 'update' then format('select public.person_update(%L, ''{"city":"Varna"}'')', tests.uid('pr-1'))
    when 'setwave' then format('select public.person_set_wave(array[%L]::uuid[], 2::smallint)', tests.uid('pr-1'))
    when 'waves' then 'select public.waves_list()'
    when 'preview' then 'select public.wave_preview(1::smallint)'
    when 'close' then 'select public.wave_close(1::smallint)'
  end
$$;

-- anon: no execute
select ok(tests.throws_code('anon', pg_temp.q('list'), '42501'), 'anon cannot call people_list');
select ok(tests.throws_code('anon', pg_temp.q('get'), '42501'), 'anon cannot call person_get');
select ok(tests.throws_code('anon', pg_temp.q('restricted'), '42501'), 'anon cannot call person_restricted_get');
select ok(tests.throws_code('anon', pg_temp.q('waves'), '42501'), 'anon cannot call waves_list');
select ok(tests.throws_code('anon', 'select public.claim_mine()', '42501'), 'anon cannot call claim_mine');
select ok(tests.throws_code('u-member', 'select public.service_senior_transition_run()', '42501'), 'a member cannot call the senior job');
select ok(tests.throws_code('u-admin', format('select public.service_person_import(%L::jsonb, %L)', '{"people":[]}', tests.uid('u-admin')), '42501'), 'even a sysadmin cannot call the import as himself (service role only)');
select ok(tests.throws_code('u-admin', format('select public.service_wave_claim_batch(1::smallint, %L)', tests.uid('u-admin')), '42501'), 'a sysadmin cannot call the wave batch as himself');

-- locked accounts
select is(pg_temp.err('x-locked-pending', pg_temp.q('list')), 'PT403|dbCore.errors.forbidden|account_inactive', 'a pending account cannot list people');
select is(pg_temp.err('x-locked-suspended', pg_temp.q('get')), 'PT403|dbCore.errors.forbidden|account_inactive', 'a suspended account cannot read a person');

-- people_list: person.read at national scope
select is((pg_temp.err('u-admin', pg_temp.q('list'))), 'no error', 'sysadmin lists people');
select is((pg_temp.err('x-exec', pg_temp.q('list'))), 'no error', 'the executive director lists people');
select is((pg_temp.err('x-natrep', pg_temp.q('list'))), 'no error', 'the national representative lists people');
select is((pg_temp.err('x-nat-officer', pg_temp.q('list'))), 'no error', 'the national secretary lists people');
select is(pg_temp.err('u-national-officer', pg_temp.q('list')), 'PT403|dbCore.errors.forbidden|permission_denied', 'the national coordinator is refused');
select is(pg_temp.err('u-officer', pg_temp.q('list')), 'PT403|dbCore.errors.forbidden|permission_denied', 'a chapter secretary is refused');
select is(pg_temp.err('u-advisor', pg_temp.q('list')), 'PT403|dbCore.errors.forbidden|permission_denied', 'a chapter chairman is refused');
select is(pg_temp.err('u-s12', pg_temp.q('list')), 'PT403|dbCore.errors.forbidden|permission_denied', 'an advisor is refused');
select is(pg_temp.err('u-member', pg_temp.q('list')), 'PT403|dbCore.errors.forbidden|permission_denied', 'a member is refused');
select is(pg_temp.err('u-parent', pg_temp.q('list')), 'PT403|dbCore.errors.forbidden|permission_denied', 'a parent is refused');

-- person_get: masked for a caller without person.read
select is((pg_temp.err('u-admin', pg_temp.q('get'))), 'no error', 'sysadmin reads a person');
select is((pg_temp.err('x-nat-officer', pg_temp.q('get'))), 'no error', 'the national secretary reads a person');
select is((pg_temp.err('x-exec', pg_temp.q('get'))), 'no error', 'the executive director reads a person');
select is(pg_temp.err('u-officer', pg_temp.q('get')), 'PT404|dbCore.errors.notFound|', 'a chapter secretary gets not found');
select is(pg_temp.err('u-advisor', pg_temp.q('get')), 'PT404|dbCore.errors.notFound|', 'a chairman gets not found');
select is(pg_temp.err('u-member', pg_temp.q('get')), 'PT404|dbCore.errors.notFound|', 'a member gets not found');
select is(pg_temp.err('u-parent', pg_temp.q('get')), 'PT404|dbCore.errors.notFound|', 'a parent gets not found');
select is(pg_temp.err('u-admin', format('select public.person_get(%L)', tests.uid('nobody'))), 'PT404|dbCore.errors.notFound|', 'a missing person is not found');
select is(pg_temp.err('u-s01', pg_temp.q('get')), 'PT404|dbCore.errors.notFound|', 'a master councilor gets not found');
select is(pg_temp.err('u-s03', format('select public.person_get(%L)', tests.uid('nobody'))), 'PT404|dbCore.errors.notFound|', 'the same answer for a missing id as for a refused caller');

-- person_restricted_get
select is((pg_temp.err('u-admin', pg_temp.q('restricted'))), 'no error', 'sysadmin reads restricted data');
select is((pg_temp.err('x-exec', pg_temp.q('restricted'))), 'no error', 'the executive director reads restricted data');
select is((pg_temp.err('x-natrep', pg_temp.q('restricted'))), 'no error', 'the national representative reads restricted data');
select is(pg_temp.err('x-nat-officer', pg_temp.q('restricted')), 'PT403|peopleDb.errors.restrictedForbidden|permission_denied', 'the national secretary reads no restricted data');
select is(pg_temp.err('u-officer', pg_temp.q('restricted')), 'PT404|dbCore.errors.notFound|', 'a chapter secretary gets not found on restricted data');
select is(pg_temp.err('u-advisor', pg_temp.q('restricted')), 'PT404|dbCore.errors.notFound|', 'a chairman gets not found on restricted data');
select is(pg_temp.err('u-member', pg_temp.q('restricted')), 'PT404|dbCore.errors.notFound|', 'a member gets not found on restricted data');
select is(pg_temp.err('u-parent', pg_temp.q('restricted')), 'PT404|dbCore.errors.notFound|', 'a parent gets not found on restricted data');
select is(pg_temp.err('u-admin', format('select public.person_restricted_get(%L)', tests.uid('nobody'))), 'PT404|dbCore.errors.notFound|', 'a missing person has no restricted record');
select is(tests.rows_as('u-admin', pg_temp.q('restricted') || ' as r') -> 0 -> 'r' ->> 'beliefAnswer', 'Synthetic belief answer', 'the restricted record holds the answer');

-- enrichment_list
select is((pg_temp.err('u-admin', pg_temp.q('enrich'))), 'no error', 'sysadmin lists enrichment answers');
select is((pg_temp.err('x-exec', pg_temp.q('enrich'))), 'no error', 'the executive director lists enrichment answers');
select is((pg_temp.err('x-natrep', pg_temp.q('enrich'))), 'no error', 'the national representative lists enrichment answers');
select is(pg_temp.err('x-nat-officer', pg_temp.q('enrich')), 'PT403|dbCore.errors.forbidden|permission_denied', 'the national secretary does not');
select is(pg_temp.err('u-officer', pg_temp.q('enrich')), 'PT403|dbCore.errors.forbidden|permission_denied', 'a chapter secretary does not');
select is(pg_temp.err('u-member', pg_temp.q('enrich')), 'PT403|dbCore.errors.forbidden|permission_denied', 'a member does not');

-- chapter_people_list: the leaders of that chapter only
select is((pg_temp.err('u-officer', pg_temp.q('chapter'))), 'no error', 'the chapter secretary lists his chapter');
select is((pg_temp.err('u-advisor', pg_temp.q('chapter'))), 'no error', 'the chapter chairman lists his chapter');
select is((pg_temp.err('u-s01', pg_temp.q('chapter'))), 'no error', 'the master councilor lists his chapter');
select is((pg_temp.err('u-admin', pg_temp.q('chapter'))), 'no error', 'the sysadmin lists a chapter');
select is(pg_temp.err('x-ch2-chairman', pg_temp.q('chapter')), 'PT403|dbCore.errors.forbidden|permission_denied', 'another chapter''s chairman is refused');
select is(pg_temp.err('u-p01', pg_temp.q('chapter')), 'PT403|dbCore.errors.forbidden|permission_denied', 'another chapter''s master councilor is refused');
select is(pg_temp.err('u-s02', pg_temp.q('chapter')), 'PT403|dbCore.errors.forbidden|permission_denied', 'a senior councilor has no person.chapter.read');
select is(pg_temp.err('u-member', pg_temp.q('chapter')), 'PT403|dbCore.errors.forbidden|permission_denied', 'a member is refused');
select is(pg_temp.err('u-parent', pg_temp.q('chapter')), 'PT403|dbCore.errors.forbidden|permission_denied', 'a parent is refused');
select is(pg_temp.err('x-natrep', pg_temp.q('chapter')), 'PT403|dbCore.errors.forbidden|permission_denied', 'the national representative has no chapter-people read');
select is(pg_temp.err('u-officer', 'select public.chapter_people_list(null)'), 'PT403|dbCore.errors.forbidden|permission_denied', 'a null chapter is refused');

-- person_update and person_set_wave: person.manage (sysadmin and executive director)
select is(pg_temp.err('u-officer', pg_temp.q('update')), 'PT403|dbCore.errors.forbidden|permission_denied', 'a chapter secretary cannot update a person');
select is(pg_temp.err('x-nat-officer', pg_temp.q('update')), 'PT403|dbCore.errors.forbidden|permission_denied', 'the national secretary cannot update a person');
select is(pg_temp.err('x-natrep', pg_temp.q('update')), 'PT403|dbCore.errors.forbidden|permission_denied', 'the national representative cannot update a person');
select is(pg_temp.err('u-member', pg_temp.q('update')), 'PT403|dbCore.errors.forbidden|permission_denied', 'a member cannot update a person');
select is(pg_temp.err('x-nat-officer', pg_temp.q('setwave')), 'PT403|dbCore.errors.forbidden|permission_denied', 'the national secretary cannot assign a wave');
select is(pg_temp.err('u-officer', pg_temp.q('setwave')), 'PT403|dbCore.errors.forbidden|permission_denied', 'a chapter secretary cannot assign a wave');
select is((select city from public.person_records where id = tests.uid('pr-1')), null, 'the refused updates changed nothing');
select is((select rollout_wave from public.person_records where id = tests.uid('pr-1')), null::smallint, 'the refused wave assignments changed nothing');
select is(pg_temp.audit_since('person.updated') + pg_temp.audit_since('wave.assigned'), 0, 'and wrote no audit row');
select is((pg_temp.err('x-exec', pg_temp.q('update'))), 'no error', 'the executive director updates a person');
select is((pg_temp.err('u-admin', pg_temp.q('setwave'))), 'no error', 'the sysadmin assigns a wave');

-- waves: wave.manage (sysadmin only); the executive director is refused
select is((pg_temp.err('u-admin', pg_temp.q('waves'))), 'no error', 'the sysadmin lists the waves');
select is((pg_temp.err('u-admin', pg_temp.q('preview'))), 'no error', 'the sysadmin previews a wave');
select is(pg_temp.err('x-exec', pg_temp.q('waves')), 'PT403|dbCore.errors.forbidden|permission_denied', 'the executive director cannot list the waves');
select is(pg_temp.err('x-exec', pg_temp.q('preview')), 'PT403|dbCore.errors.forbidden|permission_denied', 'the executive director cannot preview a wave');
select is(pg_temp.err('x-exec', pg_temp.q('close')), 'PT403|dbCore.errors.forbidden|permission_denied', 'the executive director cannot close a wave');
select is(pg_temp.err('x-natrep', pg_temp.q('close')), 'PT403|dbCore.errors.forbidden|permission_denied', 'the national representative cannot close a wave');
select is(pg_temp.err('x-nat-officer', pg_temp.q('waves')), 'PT403|dbCore.errors.forbidden|permission_denied', 'the national secretary cannot list the waves');
select is(pg_temp.err('u-officer', pg_temp.q('preview')), 'PT403|dbCore.errors.forbidden|permission_denied', 'a chapter secretary cannot preview a wave');
select is(pg_temp.err('u-member', pg_temp.q('close')), 'PT403|dbCore.errors.forbidden|permission_denied', 'a member cannot close a wave');
select is((select status from public.rollout_waves where wave = 1), 'planned', 'the refused close changed nothing');
select is(pg_temp.audit_since('wave.closed'), 0, 'and wrote no audit row');

-- audit of the reads
select is(pg_temp.audit_since('person.viewed'), 3, 'person_get audited three reads (sysadmin, national secretary, executive director)');
select is(pg_temp.audit_since('person.restricted_viewed'), 4, 'person_restricted_get audited its four successful reads');
select is(pg_temp.audit_since('person.chapter_listed'), 4, 'chapter_people_list audited its four successful calls');
select is((select count(*)::int from public.audit_log l where l.seq > (select seq from audit_mark) and l.action = 'person.viewed' and l.metadata::text ~* '(rita|example.org|DEM-R)'), 0, 'the audit rows hold no personal data');

-- the people list holds no contact, birth date or restricted field
select is((select array_agg(k order by k collate "C") from jsonb_object_keys(tests.rows_as('u-admin', pg_temp.q('list') || ' as r') -> 0 -> 'r' -> 'items' -> 0) k),
  array['ageBand', 'chapterId', 'chapterKind', 'claimState', 'demId', 'diStatus', 'displayName', 'hasBirthDate', 'hasEmail', 'hasPhone', 'id', 'isMinor', 'memberType', 'wave'],
  'people_list returns exactly the listed keys');
select is(tests.rows_as('u-admin', pg_temp.q('list') || ' as r') -> 0 -> 'r' ->> 'total', (select count(*)::text from public.person_records), 'the list counts every person record');
select is((tests.rows_as('u-admin', pg_temp.q('list') || ' as r') -> 0 -> 'r' -> 'items' -> 0)::text ~* '(rita@|2007-05|0000005)', false, 'no e-mail, phone or birth date in a list row');

-- the hidden placeholder chapters: a member there holds member-type grants only
insert into auth.users (id, email) values (tests.uid('x-national-member'), 'x-national-member@example.org');
insert into public.members (user_id, username, first_name_en, first_name_bg, last_name_en, last_name_bg, display_name_en, display_name_bg,
                            member_type, status, chapter_id, is_fictional)
select tests.uid('x-national-member'), 'x-national-member', 'Test', 'Тест', 'National', 'National', 'Test National', 'Тест National', 'advisor', 'active', c.id, true
  from public.chapters c where c.slug = 'bulgaria-chapter-at-large';
select is(internal.can_for(tests.uid('x-national-member'), 'chapter.read', jsonb_build_object('chapterId', (select id from public.chapters where slug = 'bulgaria-chapter-at-large')), internal.now()),
  true, 'a national member reads the placeholder chapter as a member does');
select is_empty($$ select p from unnest(array['account.verify', 'translation.create', 'event.create', 'event.approve', 'attendance.manage', 'member.access.manage',
     'person.chapter.read', 'person.read', 'chapter.update', 'email.send.mass']) p
   where internal.can_for(tests.uid('x-national-member'), p, jsonb_build_object('chapterId', (select id from public.chapters where slug = 'bulgaria-chapter-at-large')), internal.now()) $$,
  'and no chapter-scoped role grant: can() at the placeholder gives member-type grants only');
select is((select count(*)::int from internal.effective_grants_for(tests.uid('x-national-member'), internal.now()) g
            where g.scope_level in ('chapter', 'multi_chapter') and g.permission not in ('chapter.read', 'event.read', 'feed.read', 'resource.read', 'ritual.read', 'event.add', 'post.create', 'post.update', 'post.submit', 'resource.submit', 'parents.read')), 0,
  'no chapter-scoped grant beyond the member-type set');

select * from finish();
rollback;
