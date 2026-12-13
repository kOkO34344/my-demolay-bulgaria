-- Admin fixtures: registry chapter codes, position-to-role mappings (from the mock seed/positions.ts),
-- extra role and special assignments on catalogue personas, three registry imports (applied, failed and
-- one validated with its real plan hash), registry people with identity keys, and five open
-- exceptions. Everything is fictional. Fixed uuids 60000000-0000-4000-8000-0000000000NN.
-- The audited-RPC registry rows at the end feed 72_meta_audit.sql. This item needs no tests.lint_allow row.
-- The gate is transaction-local (set local): the deferred audit guards fire at commit, so a plain
-- `set` followed by `reset` at the end of the file would already be off when they run.
set local dm.seeding = 'on';

-- Registry chapter codes: CH-07 and VT-01 are deliberately absent (unknown chapter exceptions).
insert into public.registry_chapter_codes (code, chapter_id, created_at) values
  ('CH-01', 'c0a00000-0000-4000-8000-000000000001', '2026-01-10T09:00:00Z'),
  ('CH-02', 'c0a00000-0000-4000-8000-000000000002', '2026-01-10T09:00:00Z'),
  ('CH-03', 'c0a00000-0000-4000-8000-000000000003', '2026-01-10T09:00:00Z'),
  ('CH-04', 'c0a00000-0000-4000-8000-000000000004', '2026-01-10T09:00:00Z'),
  ('CH-05', 'c0a00000-0000-4000-8000-000000000005', '2026-01-10T09:00:00Z');

-- Mappings. The chapter roles map at priority 100, the ritual offices to no role at priority 50, the
-- national offices to national roles, plus one inactive legacy rule. CH_SENIOR_DEACON, CH_JUNIOR_STEWARD
-- and NAT_INSPECTOR have no mapping on purpose (they feed the unmapped-position exceptions).
insert into public.position_role_mappings (id, position_code, position_title_en, position_title_bg, role, scope_level, priority, active, notes, created_at, updated_at) values
  ('60000000-0000-4000-8000-000000000001', 'CH_MASTER_COUNCILOR', 'Master Councillor', 'Главен съветник', 'ch_mc', 'chapter', 100, true, 'Presiding youth officer of the chapter.', '2026-01-10T09:00:00Z', '2026-01-10T09:00:00Z'),
  ('60000000-0000-4000-8000-000000000002', 'CH_SENIOR_COUNCILOR', 'Senior Councillor', 'Старши съветник', 'ch_sc', 'chapter', 100, true, null, '2026-01-10T09:00:00Z', '2026-01-10T09:00:00Z'),
  ('60000000-0000-4000-8000-000000000003', 'CH_JUNIOR_COUNCILOR', 'Junior Councillor', 'Младши съветник', 'ch_jc', 'chapter', 100, true, null, '2026-01-10T09:00:00Z', '2026-01-10T09:00:00Z'),
  ('60000000-0000-4000-8000-000000000004', 'CH_SECRETARY', 'Chapter Secretary', 'Секретар на обителта', 'ch_sec', 'chapter', 100, true, 'Keeps minutes and records attendance.', '2026-01-10T09:00:00Z', '2026-01-10T09:00:00Z'),
  ('60000000-0000-4000-8000-000000000005', 'CH_TREASURER', 'Chapter Treasurer', 'Ковчежник на обителта', 'ch_treas', 'chapter', 100, true, null, '2026-01-10T09:00:00Z', '2026-01-10T09:00:00Z'),
  ('60000000-0000-4000-8000-000000000006', 'CH_CHAIRMAN', 'Chapter Chairman', 'Председател на обителта', 'ch_chairman', 'chapter', 100, true, 'The single advisor point of contact; approves chapter content.', '2026-01-10T09:00:00Z', '2026-01-10T09:00:00Z'),
  ('60000000-0000-4000-8000-000000000007', 'CH_CHAPLAIN', 'Chaplain', 'Капелан', null, 'chapter', 50, true, null, '2026-01-10T09:00:00Z', '2026-01-10T09:00:00Z'),
  ('60000000-0000-4000-8000-000000000008', 'CH_MARSHAL', 'Marshal', 'Маршал', null, 'chapter', 50, true, null, '2026-01-10T09:00:00Z', '2026-01-10T09:00:00Z'),
  ('60000000-0000-4000-8000-000000000009', 'CH_STANDARD_BEARER', 'Standard Bearer', 'Знаменосец', null, 'chapter', 50, true, null, '2026-01-10T09:00:00Z', '2026-01-10T09:00:00Z'),
  ('60000000-0000-4000-8000-000000000010', 'CH_ORATOR', 'Orator', 'Оратор', null, 'chapter', 50, true, null, '2026-01-10T09:00:00Z', '2026-01-10T09:00:00Z'),
  ('60000000-0000-4000-8000-000000000011', 'CH_ALMONER', 'Almoner', 'Милостинник', null, 'chapter', 50, true, null, '2026-01-10T09:00:00Z', '2026-01-10T09:00:00Z'),
  ('60000000-0000-4000-8000-000000000012', 'CH_SENTINEL', 'Sentinel', 'Страж', null, 'chapter', 50, true, 'Ritual office: no application role.', '2026-01-10T09:00:00Z', '2026-01-10T09:00:00Z'),
  ('60000000-0000-4000-8000-000000000013', 'CH_SENTINEL', 'Sentinel', 'Страж', 'ch_jc', 'chapter', 90, false, 'Legacy rule from the pilot year, kept inactive for reference.', '2026-01-10T09:00:00Z', '2026-01-10T09:00:00Z'),
  ('60000000-0000-4000-8000-000000000014', 'CH_ACTIVE_MEMBER', 'Active member', 'Активен член', null, 'chapter', 10, true, 'Default for members without an office.', '2026-01-10T09:00:00Z', '2026-01-10T09:00:00Z'),
  ('60000000-0000-4000-8000-000000000015', 'CH_ADVISOR', 'Advisor', 'Съветник', 'advisor', 'national', 100, true, 'Advisors are held nationally.', '2026-01-10T09:00:00Z', '2026-01-10T09:00:00Z'),
  ('60000000-0000-4000-8000-000000000016', 'NAT_COORDINATOR', 'National Coordinator', 'Национален координатор', 'nat_coord', 'national', 100, true, null, '2026-01-10T09:00:00Z', '2026-01-10T09:00:00Z'),
  ('60000000-0000-4000-8000-000000000017', 'NAT_SECRETARY', 'National Secretary', 'Национален секретар', 'nat_sec', 'national', 100, true, null, '2026-01-10T09:00:00Z', '2026-01-10T09:00:00Z'),
  ('60000000-0000-4000-8000-000000000018', 'NAT_MASTER_COUNCILOR', 'National Master Councillor', 'Национален главен съветник', 'nat_mc', 'national', 100, true, null, '2026-01-10T09:00:00Z', '2026-01-10T09:00:00Z'),
  ('60000000-0000-4000-8000-000000000019', 'NAT_EXECUTIVE_DIRECTOR', 'Executive Director', 'Изпълнителен директор', 'exec_director', 'national', 100, true, null, '2026-01-10T09:00:00Z', '2026-01-10T09:00:00Z'),
  ('60000000-0000-4000-8000-000000000020', 'NAT_REPRESENTATIVE', 'National Representative', 'Национален представител', 'nat_rep', 'national', 100, true, null, '2026-01-10T09:00:00Z', '2026-01-10T09:00:00Z'),
  ('60000000-0000-4000-8000-000000000021', 'NAT_TREASURER', 'National Treasurer', 'Национален ковчежник', 'nat_treas', 'national', 100, true, null, '2026-01-10T09:00:00Z', '2026-01-10T09:00:00Z');

-- Extra role assignments on catalogue personas.
--   x-senior: an ended manual term (history is kept, it grants nothing);
--   u-treasurer: a manual row next to the mapping row of the same role (the two coexist).
insert into public.role_assignments (id, user_id, role, scope_level, chapter_ids, source, assigned_by, reason, started_at, ended_at, ended_by, ended_reason) values
  ('60000000-0000-4000-8000-000000000102', tests.uid('x-senior'), 'ch_treas', 'chapter', array['c0a00000-0000-4000-8000-000000000001']::uuid[], 'manual', tests.uid('u-admin'), 'Fixture: covered the treasurer during a leave', '2025-10-01T09:00:00Z', '2026-03-01T09:00:00Z', tests.uid('u-admin'), 'Fixture: term ended'),
  ('60000000-0000-4000-8000-000000000101', tests.uid('u-treasurer'), 'ch_treas', 'chapter', array['c0a00000-0000-4000-8000-000000000001']::uuid[], 'manual', tests.uid('u-admin'), 'Fixture: manual row next to the position row', '2026-01-15T09:00:00Z', null, null, null);

-- A future special assignment with a fixed id (the target of the revoke registry row).
insert into public.special_assignments (id, user_id, permission, scope_level, chapter_ids, starts_at, ends_at, assigned_by, reason) values
  ('60000000-0000-4000-8000-000000000201', tests.uid('x-senior'), 'event.update', 'chapter', array['c0a00000-0000-4000-8000-000000000001']::uuid[],
   '2099-01-01T00:00:00Z', '2099-02-01T00:00:00Z', tests.uid('u-admin'), 'Fixture: scheduled far in the future');

-- Registry imports: applied, failed, and one validated (the only open one).
insert into public.registry_imports (id, filename, file_sha256, uploaded_by, uploaded_at, status, row_count, plan_hash, counts, errors, applied_by, applied_at, purge_after, created_at) values
  ('60000000-0000-4000-8000-000000000301', 'registry-2026-04.csv', repeat('a1', 32), tests.uid('u-admin'), '2026-04-10T08:00:00Z', 'applied', 5,
   repeat('b2', 32), '{"imported":4,"updated":0,"unchanged":0,"deactivated":0}', '[]', tests.uid('u-admin'), '2026-04-10T09:00:00Z', '2026-05-10T09:00:00Z', '2026-04-10T08:00:00Z'),
  ('60000000-0000-4000-8000-000000000302', 'registry-2026-05.csv', repeat('c3', 32), tests.uid('u-admin'), '2026-05-10T08:00:00Z', 'failed', 4,
   null, '{}', '[{"externalRef":"","code":"P0001","message":{"en":"The import could not be applied; nothing was changed.","bg":"Импортът не можа да бъде приложен; нищо не е променено."}}]',
   null, null, null, '2026-05-10T08:00:00Z'),
  ('60000000-0000-4000-8000-000000000303', 'registry-2026-06.csv', repeat('d4', 32), tests.uid('u-admin'), '2026-05-30T08:00:00Z', 'validated', 3,
   null, '{"imported":0,"updated":3,"unchanged":0,"deactivated":0}', '[]', null, null, null, '2026-05-30T08:00:00Z');

-- Registry people (no names, no birth dates). identity_key is computed from the member record, so a
-- genuine match, a wrong birth date and a wrong last name can be told apart.
insert into public.registry_people (dem_id, external_ref, chapter_code, chapter_id, member_type, position_code, position_title_en, position_title_bg,
                                    position_level, position_chapter_id, registry_status, identity_key, first_seen_import, last_seen_import, imported_at)
select m.dem_id, 'REG-10001', 'CH-01', m.chapter_id, 'active', 'CH_SECRETARY', 'Chapter Secretary', 'Секретар на обителта', 'chapter', m.chapter_id, 'active',
       internal.registry_identity_key(m.dem_id, p.birth_date, m.last_name_en), '60000000-0000-4000-8000-000000000301', '60000000-0000-4000-8000-000000000301', '2026-04-10T09:00:00Z'
  from public.members m join public.member_private p using (user_id) where m.user_id = tests.uid('x-adult-member');
insert into public.registry_people (dem_id, external_ref, chapter_code, chapter_id, member_type, position_code, position_title_en, position_title_bg,
                                    position_level, position_chapter_id, registry_status, identity_key, first_seen_import, last_seen_import, imported_at)
select m.dem_id, 'REG-10002', 'CH-01', m.chapter_id, 'senior', 'CH_TREASURER', 'Chapter Treasurer', 'Ковчежник на обителта', 'chapter', m.chapter_id, 'active',
       internal.registry_identity_key(m.dem_id, p.birth_date + 1, m.last_name_en), '60000000-0000-4000-8000-000000000301', '60000000-0000-4000-8000-000000000301', '2026-04-10T09:00:00Z'
  from public.members m join public.member_private p using (user_id) where m.user_id = tests.uid('x-senior');
insert into public.registry_people (dem_id, external_ref, chapter_code, chapter_id, member_type, position_code, position_title_en, position_title_bg,
                                    position_level, position_chapter_id, registry_status, identity_key, first_seen_import, last_seen_import, imported_at)
select m.dem_id, 'REG-10003', 'CH-01', m.chapter_id, 'active', 'CH_JUNIOR_COUNCILOR', 'Junior Councillor', 'Младши съветник', 'chapter', m.chapter_id, 'active',
       internal.registry_identity_key(m.dem_id, p.birth_date, 'Wrongname'), '60000000-0000-4000-8000-000000000301', '60000000-0000-4000-8000-000000000301', '2026-04-10T09:00:00Z'
  from public.members m join public.member_private p using (user_id) where m.user_id = tests.uid('u-s06');
-- A DeM ID no member holds (parents never hold one), carrying a chairman position.
insert into public.registry_people (dem_id, external_ref, chapter_code, chapter_id, member_type, position_code, position_title_en, position_title_bg,
                                    position_level, position_chapter_id, registry_status, identity_key, first_seen_import, last_seen_import, imported_at) values
  ('DEM-BG-9100', 'REG-10004', 'CH-01', 'c0a00000-0000-4000-8000-000000000001', 'advisor', 'CH_CHAIRMAN', 'Chapter Chairman', 'Председател на обителта', 'chapter',
   'c0a00000-0000-4000-8000-000000000001', 'active', internal.registry_identity_key('DEM-BG-9100', date '1980-01-15', 'Fictional'),
   '60000000-0000-4000-8000-000000000301', '60000000-0000-4000-8000-000000000301', '2026-04-10T09:00:00Z');

-- The validated import: three staged rows (plan already built) and its real plan hash.
insert into public.registry_import_rows (import_id, row_no, external_ref, dem_id, first_name, last_name, birth_date, chapter_code, position_code,
                                         position_title_en, position_title_bg, member_type, registry_status, identity_key, plan_action, plan, matched_user_id)
select '60000000-0000-4000-8000-000000000303', v.n, rp.external_ref, rp.dem_id, 'Fictional', m.last_name_en, p.birth_date, 'CH-01', rp.position_code,
       rp.position_title_en, rp.position_title_bg, rp.member_type, 'active', rp.identity_key, 'update', '{"action":"update"}', m.user_id
  from (values (1, 'x-adult-member'), (2, 'x-senior'), (3, 'u-s06')) v(n, persona)
  join public.members m on m.user_id = tests.uid(v.persona)
  join public.member_private p on p.user_id = m.user_id
  join public.registry_people rp on rp.dem_id = upper(m.dem_id);
update public.registry_imports set plan_hash = internal.registry_plan_hash(id) where id = '60000000-0000-4000-8000-000000000303';

-- Five open exceptions of different kinds (generic texts only).
insert into public.registry_exceptions (id, import_id, kind, external_ref, dem_id, position_code, chapter_code, details, created_at) values
  ('60000000-0000-4000-8000-000000000401', '60000000-0000-4000-8000-000000000301', 'unmapped_position', 'REG-20001', 'DEM-BG-9101', 'CH_SENIOR_DEACON', 'CH-01',
   '{"en":"The position code CH_SENIOR_DEACON has no role mapping.","bg":"Кодът на длъжността CH_SENIOR_DEACON няма съпоставена роля."}', '2026-04-10T09:00:00Z'),
  ('60000000-0000-4000-8000-000000000402', '60000000-0000-4000-8000-000000000301', 'duplicate_member', 'REG-20002', 'DEM-BG-9102', 'CH_ORATOR', 'CH-02',
   '{"en":"The same DeM ID appears more than once in the file; the rows were skipped.","bg":"Един и същ DeM ID се среща повече от веднъж във файла; редовете са пропуснати."}', '2026-04-10T09:00:00Z'),
  ('60000000-0000-4000-8000-000000000403', '60000000-0000-4000-8000-000000000301', 'unknown_chapter', 'REG-20003', 'DEM-BG-9103', 'CH_MARSHAL', 'CH-07',
   '{"en":"The chapter code CH-07 is not known; the row was skipped.","bg":"Кодът на обител CH-07 не е известен; редът е пропуснат."}', '2026-04-10T09:00:00Z'),
  ('60000000-0000-4000-8000-000000000404', '60000000-0000-4000-8000-000000000301', 'conflict', 'REG-20004', 'DEM-BG-9104', 'CH_SECRETARY', 'CH-02',
   '{"en":"The chapter in the registry differs from the chapter of the member.","bg":"Обителта в регистъра се различава от обителта на члена."}', '2026-04-10T09:00:00Z'),
  ('60000000-0000-4000-8000-000000000405', '60000000-0000-4000-8000-000000000301', 'identity_mismatch', 'REG-10002', 'DEM-BG-9023', 'CH_TREASURER', 'CH-01',
   '{"en":"The registry entry does not match the member record (identity check failed); no role was granted.","bg":"Записът в регистъра не съвпада с членския запис (проверката на самоличността е неуспешна); не е дадена роля."}', '2026-04-10T09:00:00Z');

-- Audited-RPC registry (72_meta_audit.sql): every row is called as u-admin and must write exactly one
-- row of its action. registry_import_create, _validate, _apply and reapply_position_mappings are
-- covered by 86_admin_registry.sql / 86_admin_mappings.sql instead: create is blocked by the open
-- validated import, and apply and reapply write a variable number of rows.
insert into tests.audited_rpcs (rpc, action, persona, args) values
  ('assign_role', 'role.assigned', 'u-admin',
   '{"p_user_id":"uid:x-adult-member","p_role":"ch_jc","p_scope":{"level":"chapter","chapterIds":["c0a00000-0000-4000-8000-000000000001"]},"p_reason":"Registry meta-test"}'),
  ('end_role', 'role.removed', 'u-admin',
   '{"p_assignment_id":"60000000-0000-4000-8000-000000000101","p_reason":"Registry meta-test"}'),
  ('create_special_assignment', 'special_assignment.created', 'u-admin',
   '{"p_user_id":"uid:x-adult-member","p_permission":"event.create","p_scope":{"level":"chapter","chapterIds":["c0a00000-0000-4000-8000-000000000001"]},"p_starts_at":"2099-03-01T00:00:00Z","p_ends_at":"2099-04-01T00:00:00Z","p_reason":"Registry meta-test","p_approver_id":"uid:u-s01"}'),
  ('revoke_special_assignment', 'special_assignment.revoked', 'u-admin',
   '{"p_id":"60000000-0000-4000-8000-000000000201","p_reason":"Registry meta-test"}'),
  ('create_position_mapping', 'mapping.created', 'u-admin',
   '{"p_input":{"positionCode":"CH_META_TEST","positionTitle":{"en":"Meta test","bg":"Мета тест"},"role":"ch_sec","scopeLevel":"chapter","priority":100,"active":true,"notes":""}}'),
  ('update_position_mapping', 'mapping.updated', 'u-admin',
   '{"p_id":"60000000-0000-4000-8000-000000000007","p_input":{"positionCode":"CH_CHAPLAIN","positionTitle":{"en":"Chaplain","bg":"Капелан"},"role":null,"scopeLevel":"chapter","priority":50,"active":true,"notes":"Registry meta-test"}}'),
  ('delete_position_mapping', 'mapping.deleted', 'u-admin',
   '{"p_id":"60000000-0000-4000-8000-000000000013"}'),
  ('registry_import_discard', 'sync.discarded', 'u-admin',
   '{"p_import_id":"60000000-0000-4000-8000-000000000303"}'),
  ('resolve_registry_exception', 'sync.exception_resolved', 'u-admin',
   '{"p_id":"60000000-0000-4000-8000-000000000401","p_action":"manual","p_note":"Registry meta-test"}'),
  ('ignore_registry_exception', 'sync.exception_ignored', 'u-admin',
   '{"p_id":"60000000-0000-4000-8000-000000000402","p_note":"Registry meta-test"}');

