-- Admin position mappings: create, update, delete, reapply_position_mappings, apply_mapped_role, preview
-- and the imported-positions list. Only the system administrator (role.mapping.manage) may change
-- mappings; national and chapter roles get PT403.
begin;
select plan(96);

select tests.set_now('2026-06-01T00:00:00Z');

create function pg_temp.hint(p text, q text) returns text language plpgsql as $$
declare v text;
begin
  perform tests.as_persona(p);
  begin
    execute q;
  exception when others then
    get stacked diagnostics v = pg_exception_hint;
    perform tests.reset();
    return v;
  end;
  perform tests.reset();
  return null;
end $$;
create function pg_temp.call(p text, q text) returns jsonb language sql as $$
  select tests.rows_as(p, format('select (%s) as r', q)) -> 0 -> 'r'
$$;
-- a mapping input for create/update
create function pg_temp.inp(code text, role text default 'ch_sec', level text default 'chapter', prio int default 100, active boolean default true, notes text default '') returns text language sql as $$
  select format('%L::jsonb', jsonb_build_object('positionCode', code, 'positionTitle', jsonb_build_object('en', 'Title', 'bg', 'Заглавие'), 'role', role,
                                             'scopeLevel', level, 'priority', prio, 'active', active, 'notes', notes)::text)
$$;
create function pg_temp.mk(code text, role text default 'ch_sec', level text default 'chapter', prio int default 100, active boolean default true, notes text default '') returns text language sql as $$
  select 'select public.create_position_mapping(' || pg_temp.inp(code, role, level, prio, active, notes) || ')'
$$;
create function pg_temp.mid(code text) returns uuid language sql as $$
  select id from public.position_role_mappings where position_code = code and active order by priority desc limit 1
$$;

-- ---- anon -----------------------------------------------------------------------------------------------------
select ok(tests.throws_code('anon', pg_temp.mk('CH_ANON'), '42501'), 'anon cannot create a mapping');
select ok(tests.throws_code('anon', $$ select public.reapply_position_mappings() $$, '42501'), 'anon cannot reapply');
select ok(tests.throws_code('anon', $$ select public.preview_position_mapping('CH_SECRETARY') $$, '42501'), 'anon cannot preview');
select ok(tests.throws_code('anon', $$ select * from public.position_role_mappings_v $$, '42501'), 'anon cannot read position_role_mappings_v');
select ok(tests.throws_code('anon', $$ select public.list_imported_positions() $$, '42501'), 'anon cannot list imported positions');

-- ---- who may manage ------------------------------------------------------------------------------------------------
select is(pg_temp.hint('u-s12', pg_temp.mk('CH_NEW')), 'permission_denied', 'a chapter chairman cannot create a mapping');
select is(pg_temp.hint('u-national-officer', pg_temp.mk('CH_NEW')), 'permission_denied', 'a national coordinator cannot create a mapping');
select is(pg_temp.hint('x-nat-officer', pg_temp.mk('CH_NEW')), 'permission_denied', 'a national secretary cannot create a mapping');
select is(pg_temp.hint('u-officer', pg_temp.mk('CH_NEW')), 'permission_denied', 'a chapter secretary cannot create a mapping');
select ok(tests.throws_code('x-locked-suspended', pg_temp.mk('CH_NEW'), 'PT403'), 'a locked role holder cannot create a mapping');
select ok(tests.throws_code('x-locked-pending', format($$ select public.update_position_mapping(%L, %s) $$, pg_temp.mid('CH_SECRETARY'), pg_temp.inp('CH_SECRETARY')), 'PT403'), 'a locked role holder cannot update a mapping');
select is(pg_temp.hint('u-s12', format($$ select public.delete_position_mapping(%L) $$, pg_temp.mid('CH_SECRETARY'))), 'permission_denied', 'a chapter chairman cannot delete a mapping');
select is(pg_temp.hint('u-s12', $$ select public.reapply_position_mappings() $$), 'permission_denied', 'a chapter chairman cannot reapply');
select is(pg_temp.hint('u-national-officer', $$ select public.reapply_position_mappings() $$), 'permission_denied', 'a national coordinator cannot reapply');
select is(tests.rows_as('u-s01', $$ select id from public.position_role_mappings_v $$), '[]'::jsonb, 'a master councillor reads no mapping (needs role.read or role.mapping.manage)');
select ok(jsonb_array_length(tests.rows_as('u-s12', $$ select id from public.position_role_mappings_v $$)) > 20, 'a chairman (role.read) reads the mappings');
select ok(tests.throws_code('u-s12', $$ insert into public.position_role_mappings (position_code, role, scope_level) values ('X_X', 'nat_sec', 'national') $$, '42501'), 'a direct insert is refused');

-- ---- create ----------------------------------------------------------------------------------------------------------
create temp table made on commit drop as select pg_temp.call('u-admin', pg_temp.mk('ch_new_office', notes => 'Fresh')) as r;
select is(tests.keys((select r from made)), array['active','id','notes','positionCode','positionTitle','priority','role','scopeLevel','updatedAt','updatedBy'], 'create_position_mapping returns the PositionRoleMapping keys');
select is((select r ->> 'positionCode' from made), 'CH_NEW_OFFICE', 'the code is upper-cased');
select is((select r ->> 'updatedBy' from made), tests.uid('u-admin')::text, 'updated_by is the actor');
select is((select count(*)::int from public.audit_log where action = 'mapping.created' and entity_type = 'position_mapping' and entity_id = (select r ->> 'id' from made)), 1, 'one mapping.created audit row (entity position_mapping)');
select is((select metadata ->> 'positionCode' from public.audit_log where action = 'mapping.created' and entity_id = (select r ->> 'id' from made)), 'CH_NEW_OFFICE', 'the audit metadata holds the position code');
select is(pg_temp.call('u-admin', pg_temp.mk('CH_NO_ROLE', role => null, prio => 50)) ->> 'role', null, 'a mapping may carry no role (ritual offices)');
select ok(tests.throws_code('u-admin', pg_temp.mk('CH_NEW_OFFICE'), 'PT409', 'admin.errors.mappingDuplicate'), 'a duplicate active (code, priority) gives PT409 mappingDuplicate');
select is((pg_temp.call('u-admin', pg_temp.mk('CH_NEW_OFFICE', prio => 120)) ->> 'priority')::int, 120, 'the same code at another priority is fine');
select is((pg_temp.call('u-admin', pg_temp.mk('CH_NEW_OFFICE', prio => 100, active => false)) ->> 'active'), 'false', 'an inactive duplicate is fine');
select ok(tests.throws_code('u-admin', pg_temp.mk('CH_SYS', role => 'sysadmin', level => 'system'), 'PT422'), 'a sysadmin mapping gives PT422');
select ok(tests.throws_code('u-admin', pg_temp.mk('CH_BAD', level => 'national'), 'PT422', 'dbCore.errors.invalidScope'), 'a scope the role does not allow gives PT422');
select ok(tests.throws_code('u-admin', pg_temp.mk('CH_BAD', role => 'no_such_role'), 'PT422'), 'an unknown role gives PT422');
select ok(tests.throws_code('u-admin', pg_temp.mk('CH_BAD', prio => 1001), 'PT422'), 'a priority over 1000 gives PT422');
select ok(tests.throws_code('u-admin', pg_temp.mk('CH_BAD', prio => -1), 'PT422'), 'a negative priority gives PT422');
select ok(tests.throws_code('u-admin', pg_temp.mk('CH_BAD', notes => repeat('x', 501)), 'PT422'), 'notes over 500 characters give PT422');
select ok(tests.throws_code('u-admin', pg_temp.mk('bad code!'), 'PT422'), 'a malformed code gives PT422');
select ok(tests.throws_code('u-admin', $$ select public.create_position_mapping('{"positionCode":"CH_X","positionTitle":{"en":"T","bg":"Т"},"scopeLevel":"chapter","priority":1,"active":true}') $$, 'PT422'), 'a missing role key gives PT422');

-- ---- update and delete ------------------------------------------------------------------------------------------------------
select is((pg_temp.call('u-admin', format($$ public.update_position_mapping(%L, %s) $$, (select r ->> 'id' from made), pg_temp.inp('CH_NEW_OFFICE', role => 'ch_treas', notes => 'Edited'))) ->> 'role'), 'ch_treas', 'update_position_mapping changes the role');
select is((select count(*)::int from public.audit_log where action = 'mapping.updated' and entity_id = (select r ->> 'id' from made)), 1, 'one mapping.updated audit row');
select ok(tests.throws_code('u-admin', format($$ select public.update_position_mapping(%L, %s) $$, (select r ->> 'id' from made), pg_temp.inp('CH_NEW_OFFICE', role => 'sysadmin', level => 'system')), 'PT422'), 'update cannot mint a sysadmin');
select ok(tests.throws_code('u-admin', format($$ select public.update_position_mapping(%L, %s) $$, (select r ->> 'id' from made), pg_temp.inp('CH_NEW_OFFICE', prio => 120)), 'PT409', 'admin.errors.mappingDuplicate'), 'update into a duplicate gives PT409');
select ok(tests.throws_code('u-admin', format($$ select public.update_position_mapping(gen_random_uuid(), %s) $$, pg_temp.inp('CH_NEW_OFFICE')), 'PT404'), 'an unknown mapping gives PT404');
select is((pg_temp.call('u-admin', format($$ public.delete_position_mapping(%L) $$, (select r ->> 'id' from made))) ->> 'id'), (select r ->> 'id' from made), 'delete_position_mapping removes an unused mapping');
select is((select count(*)::int from public.audit_log where action = 'mapping.deleted' and entity_id = (select r ->> 'id' from made)), 1, 'one mapping.deleted audit row');
select ok(tests.throws_code('u-admin', format($$ select public.delete_position_mapping(%L) $$, (select r ->> 'id' from made)), 'PT404'), 'deleting twice gives PT404');

-- ---- registry people and apply_mapped_role -----------------------------------------------------------------------------------
select is(internal.apply_mapped_role(tests.uid('u-s01'), null, tests.uid('u-admin')) ->> 'outcome', 'no_position', 'a member without a registry record: no_position');
select is(internal.apply_mapped_role(tests.uid('u-par1'), null, tests.uid('u-admin')) ->> 'outcome', 'no_position', 'a parent holds no DeM ID: no_position (never a role)');
select is(internal.apply_mapped_role(tests.uid('x-senior'), null, tests.uid('u-admin')) ->> 'reason', 'identity_mismatch', 'a wrong birth date gives no role (identity_mismatch)');
select is(internal.apply_mapped_role(tests.uid('u-s06'), null, tests.uid('u-admin')) ->> 'reason', 'identity_mismatch', 'a correct birth date but a different last name gives no role');
select is((select count(*)::int from public.registry_exceptions where kind = 'identity_mismatch' and status = 'open' and external_ref in ('REG-10002', 'REG-10003')), 2, 'both mismatches are open identity_mismatch exceptions (the existing one is kept)');
select is((select count(*)::int from public.role_assignments where user_id in (tests.uid('x-senior'), tests.uid('u-s06')) and source = 'mapping'), 0, 'neither impostor holds a mapped role');

-- locked members (synthetic registry rows with a valid identity key)
insert into public.registry_people (dem_id, external_ref, chapter_code, chapter_id, member_type, position_code, position_level, position_chapter_id, registry_status, identity_key, first_seen_import, last_seen_import)
select upper(m.dem_id), 'REG-T-' || m.username, 'CH-01', m.chapter_id, 'active', 'CH_SECRETARY', 'chapter', m.chapter_id, 'active',
       internal.registry_identity_key(m.dem_id, p.birth_date, m.last_name_en), '60000000-0000-4000-8000-000000000301', '60000000-0000-4000-8000-000000000301'
  from public.members m join public.member_private p using (user_id)
 where m.user_id in (tests.uid('u-s10'), tests.uid('u-s11'), tests.uid('x-expelled'));
select is(internal.apply_mapped_role(tests.uid('u-s10'), null, tests.uid('u-admin')) ->> 'outcome', 'no_role', 'a suspended member gets no role');
select is(internal.apply_mapped_role(tests.uid('u-s11'), null, tests.uid('u-admin')) ->> 'outcome', 'no_role', 'a pending member gets no role');
select is(internal.apply_mapped_role(tests.uid('x-expelled'), null, tests.uid('u-admin')) ->> 'outcome', 'no_role', 'an expelled member gets no role');
select is((select count(*)::int from public.role_assignments where user_id in (tests.uid('u-s10'), tests.uid('u-s11'), tests.uid('x-expelled')) and source = 'mapping'), 0, 'locked members hold no mapped role');

-- ---- reapply -------------------------------------------------------------------------------------------------------------------
select is(pg_temp.call('u-admin', $$ public.reapply_position_mappings() $$), '{"changed": 1}'::jsonb, 'reapply grants the genuine registrant their role (a late registrant)');
select is((select role || ':' || scope_level || ':' || chapter_ids[1]::text from public.role_assignments where user_id = tests.uid('x-adult-member') and source = 'mapping' and ended_at is null),
  'ch_sec:chapter:c0a00000-0000-4000-8000-000000000001', 'the mapped role is ch_sec at the registry chapter');
select is((select mapping_id from public.role_assignments where user_id = tests.uid('x-adult-member') and source = 'mapping' and ended_at is null), pg_temp.mid('CH_SECRETARY'), 'the row points at the mapping');
select is((select count(*)::int from public.audit_log where action = 'role.assigned' and subject_user_id = tests.uid('x-adult-member') and metadata ->> 'source' = 'mapping'), 1, 'one role.assigned audit row for the change (source mapping)');
select ok(tests.notified(tests.uid('x-adult-member'), 'messages.notifications.roleChanged'), 'the changed member is notified');
select is(pg_temp.call('u-admin', $$ public.reapply_position_mappings() $$), '{"changed": 0}'::jsonb, 'a second reapply changes nothing');
select is((select count(*)::int from public.audit_log where action = 'role.assigned' and subject_user_id = tests.uid('x-adult-member')), 1, 'and writes no audit row');
select is(pg_temp.call('u-admin', $$ public.reapply_position_mappings('CH_TREASURER') $$), '{"changed": 0}'::jsonb, 'reapply can be limited to one position code');

-- a manual row survives a re-application
select is((pg_temp.call('u-admin', $$ public.assign_role(tests.uid('x-adult-member'), 'ch_jc', '{"level":"chapter","chapterIds":["c0a00000-0000-4000-8000-000000000001"]}', 'Manual helper role') $$) ->> 'source'), 'manual', 'a manual role next to the mapped one');
-- deactivating the mapping and reapplying ends the mapped role
select is((pg_temp.call('u-admin', format($$ public.update_position_mapping(%L, %s) $$, pg_temp.mid('CH_SECRETARY'), pg_temp.inp('CH_SECRETARY', active => false))) ->> 'active'), 'false', 'the mapping is deactivated (no automatic re-application)');
select is((select count(*)::int from public.role_assignments where user_id = tests.uid('x-adult-member') and source = 'mapping' and ended_at is null), 1, 'the stale mapped role is still in force until reapply');
select is(pg_temp.call('u-admin', $$ public.reapply_position_mappings() $$), '{"changed": 1}'::jsonb, 'reapply ends the role of a deactivated mapping');
select is((select ended_reason from public.role_assignments where user_id = tests.uid('x-adult-member') and source = 'mapping' order by created_at desc limit 1), 'mapping_changed', 'the term ended with mapping_changed');
select is((select count(*)::int from public.audit_log where action = 'role.removed' and subject_user_id = tests.uid('x-adult-member') and metadata ->> 'source' = 'mapping'), 1, 'one role.removed audit row for the change');
select is((select count(*)::int from public.role_assignments where user_id = tests.uid('x-adult-member') and source = 'manual' and role = 'ch_jc' and ended_at is null), 1, 'the manual row survived the re-application');
-- reactivate: the role comes back, and the term history is kept
select is((pg_temp.call('u-admin', format($$ public.update_position_mapping(%L, %s) $$, (select id from public.position_role_mappings where position_code = 'CH_SECRETARY' and not active), pg_temp.inp('CH_SECRETARY', active => true))) ->> 'active'), 'true', 'the mapping is active again');
select is(pg_temp.call('u-admin', $$ public.reapply_position_mappings() $$), '{"changed": 1}'::jsonb, 'reapply grants the role again as a new row');
select is((select count(*)::int from public.role_assignments where user_id = tests.uid('x-adult-member') and source = 'mapping'), 2, 'the ended term stays as history next to the new one');
select ok(tests.throws_code('u-admin', format($$ select public.delete_position_mapping(%L) $$, pg_temp.mid('CH_SECRETARY')), 'PT409', 'admin.errors.mappingInUse'), 'deleting a mapping that role terms point at gives PT409 mappingInUse');

-- ---- the remaining outcomes -----------------------------------------------------------------------------------------------------------
-- unmapped: a valid registrant whose position has no mapping at all
update public.registry_people set position_code = 'CH_SENIOR_DEACON' where dem_id = (select upper(dem_id) from public.members where user_id = tests.uid('x-adult-member'));
select is(internal.apply_mapped_role(tests.uid('x-adult-member'), null, tests.uid('u-admin')) ->> 'outcome', 'unmapped', 'an unmapped position changes nothing (outcome unmapped)');
select is((select count(*)::int from public.registry_exceptions where kind = 'unmapped_position' and status = 'open' and position_code = 'CH_SENIOR_DEACON'), 2, 'and raises an unmapped_position exception (next to the fixture one)');
select is((select count(*)::int from public.role_assignments where user_id = tests.uid('x-adult-member') and source = 'mapping' and ended_at is null), 1, 'the existing mapped role is untouched');
-- no_role: a ritual office ends the mapped role
update public.registry_people set position_code = 'CH_CHAPLAIN' where dem_id = (select upper(dem_id) from public.members where user_id = tests.uid('x-adult-member'));
select is(internal.apply_mapped_role(tests.uid('x-adult-member'), null, tests.uid('u-admin')) -> 'changed', 'true'::jsonb, 'a ritual office ends the mapped role');
select is(internal.apply_mapped_role(tests.uid('x-adult-member'), null, tests.uid('u-admin')) ->> 'outcome', 'no_role', 'and the outcome is no_role');
-- mapped: back to a mapped position
update public.registry_people set position_code = 'CH_TREASURER' where dem_id = (select upper(dem_id) from public.members where user_id = tests.uid('x-adult-member'));
select is(internal.apply_mapped_role(tests.uid('x-adult-member'), null, tests.uid('u-admin')) ->> 'outcome', 'mapped', 'a mapped position: outcome mapped');
-- a chapter-level position in another chapter becomes a conflict exception
update public.registry_people set position_chapter_id = 'c0a00000-0000-4000-8000-000000000002'
 where dem_id = (select upper(dem_id) from public.members where user_id = tests.uid('x-adult-member'));
select is(internal.apply_mapped_role(tests.uid('x-adult-member'), null, tests.uid('u-admin')) ->> 'reason', 'conflict', 'a position in another chapter than the home chapter is a conflict');
select is((select count(*)::int from public.registry_exceptions where kind = 'conflict' and status = 'open' and dem_id = (select upper(dem_id) from public.members where user_id = tests.uid('x-adult-member'))), 1, 'a conflict exception row exists');
-- left registrants keep their role and are not suspended
update public.registry_people set registry_status = 'left', position_chapter_id = 'c0a00000-0000-4000-8000-000000000001'
 where dem_id = (select upper(dem_id) from public.members where user_id = tests.uid('x-adult-member'));
select is(internal.apply_mapped_role(tests.uid('x-adult-member'), null, tests.uid('u-admin')) ->> 'outcome', 'no_position', 'a registrant who left gives no_position');
select is((select status from public.members where user_id = tests.uid('x-adult-member')), 'active', 'and the account is not suspended');

-- ---- privileges ------------------------------------------------------------------------------------------------------------------------
select is(has_function_privilege('authenticated', 'internal.apply_mapped_role(uuid, uuid, uuid)', 'execute'), false, 'internal.apply_mapped_role is not executable by authenticated');
select ok(tests.throws_code('u-admin', $$ select internal.apply_mapped_role(tests.uid('x-adult-member'), null, tests.uid('u-admin')) $$, '42501'), 'calling apply_mapped_role as a persona fails');
select is(has_function_privilege('anon', 'public.create_position_mapping(jsonb, uuid)', 'execute'), false, 'anon has no execute on create_position_mapping');

-- ---- preview and imported positions -------------------------------------------------------------------------------------------------------
select is(tests.keys(pg_temp.call('u-admin', $$ public.preview_position_mapping('ch_treasurer') $$)), array['affectedMemberCount','exampleScope','matchedMapping','positionCode','role','scopeLevel'], 'preview_position_mapping returns the MappingPreview keys');
select is(pg_temp.call('u-admin', $$ public.preview_position_mapping('CH_TREASURER') $$) ->> 'role', 'ch_treas', 'the preview names the mapped role');
select is(pg_temp.call('u-admin', $$ public.preview_position_mapping('CH_TREASURER') $$) -> 'matchedMapping' ->> 'positionCode', 'CH_TREASURER', 'the preview carries the matched mapping');
select is((pg_temp.call('u-admin', $$ public.preview_position_mapping('CH_TREASURER') $$) ->> 'affectedMemberCount')::int, 1, 'the administrator counts every active holder (x-adult-member left the registry above)');
select is((pg_temp.call('x-ch2-chairman', $$ public.preview_position_mapping('CH_TREASURER') $$) ->> 'affectedMemberCount')::int, 0, 'the ch-2 chairman counts only members of the chapters they see (none)');
select is((pg_temp.call('u-s12', $$ public.preview_position_mapping('CH_TREASURER') $$) ->> 'affectedMemberCount')::int, 1, 'the ch-1 chairman counts the ch-1 active holders');
select is(pg_temp.call('u-admin', $$ public.preview_position_mapping('NAT_INSPECTOR') $$), '{"role": null, "scopeLevel": null, "exampleScope": null, "positionCode": "NAT_INSPECTOR", "matchedMapping": null, "affectedMemberCount": 0}'::jsonb, 'an unmapped code previews as unmapped');
select is(pg_temp.hint('u-s01', $$ select public.preview_position_mapping('CH_TREASURER') $$), 'permission_denied', 'a master councillor cannot preview (no role.read)');
select ok(tests.throws_code('x-locked-expelled', $$ select public.preview_position_mapping('CH_TREASURER') $$, 'PT403'), 'a locked role holder cannot preview');
select is(tests.keys((tests.rows_as('u-admin', $$ select public.list_imported_positions() as r $$) -> 0 -> 'r')), array['code','level','mappingId','memberCount','title'], 'list_imported_positions returns the ImportedPositionSummary keys');
select is((select count(*)::int from jsonb_array_elements(tests.rows_as('u-admin', $$ select public.list_imported_positions() as r $$)) e where e -> 'r' ->> 'code' = 'CH_TREASURER'), 1, 'the treasurer position is listed once');
select is(tests.rows_as('x-ch2-chairman', $$ select (public.list_imported_positions() ->> 'memberCount')::int as n $$), '[{"n": 0}, {"n": 0}, {"n": 0}, {"n": 0}]'::jsonb, 'the ch-2 chairman counts no ch-1 member in the list');

select * from finish();
rollback;
