-- M2c.9: only a system administrator applies a registry import or maps a position from an exception
-- (decision 26: the Executive Director and the National Secretary hold integration.read / integration.manage at
-- national scope, so they stage, check, discard and handle exceptions, but registry_import_apply and the
-- map_position resolution give roles without a rank check and need system.manage). A checked import
-- notifies the system administrators once (decision 29). Bodies are copied from 20260101600080 and changed only
-- by the gate lines and the notification block; signatures, security definer and grants are unchanged.

create or replace function public.registry_import_validate(p_import_id uuid, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid;
  v_replay boolean;
  v_imp public.registry_imports%rowtype;
  v_now timestamptz := internal.now();
  r public.registry_import_rows%rowtype;
  v_existing public.registry_people%rowtype;
  v_has_existing boolean;
  v_chapter uuid;
  v_member public.members%rowtype;
  v_has_member boolean;
  v_dup boolean;
  v_action text;
  v_counts jsonb;
  v_imported int := 0;
  v_updated int := 0;
  v_unchanged int := 0;
  v_left int := 0;
  v_exceptions int;
  v_hash text;
  v_first boolean;
begin
  v_uid := internal.registry_gate('integration.manage');
  v_replay := internal.audit_replay(v_uid, p_request_id, 'sync.validated');
  select * into v_imp from public.registry_imports i where i.id = p_import_id for update;
  if not found then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if v_imp.status not in ('staging', 'validated') then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'invalid_transition');
  end if;
  if (select count(*) from public.registry_import_rows x where x.import_id = p_import_id) <> v_imp.row_count then
    perform internal.raise_validation('admin.errors.rowCountMismatch', pg_catalog.jsonb_build_object('rows', 'mismatch'));
  end if;
  v_first := v_imp.status = 'staging';
  if not v_replay then
    delete from public.registry_exceptions e where e.import_id = p_import_id and e.status = 'open';
    for r in select * from public.registry_import_rows x where x.import_id = p_import_id order by x.row_no loop
      v_dup := exists (select 1 from public.registry_import_rows y where y.import_id = p_import_id and y.dem_id = r.dem_id and y.row_no <> r.row_no);
      select c.chapter_id into v_chapter from public.registry_chapter_codes c where c.code = r.chapter_code;
      select * into v_existing from public.registry_people p where p.dem_id = r.dem_id;
      v_has_existing := found;
      select * into v_member from public.members m where upper(m.dem_id) = r.dem_id;
      v_has_member := found;
      if v_dup then
        v_action := 'skip';
        perform internal.registry_open_exception(p_import_id, 'duplicate_member', r.external_ref, r.dem_id, r.position_code, r.chapter_code,
          'The same DeM ID appears more than once in the file; the rows were skipped.',
          'Един и същ DeM ID се среща повече от веднъж във файла; редовете са пропуснати.');
      elsif v_chapter is null then
        v_action := 'skip';
        perform internal.registry_open_exception(p_import_id, 'unknown_chapter', r.external_ref, r.dem_id, r.position_code, r.chapter_code,
          'The chapter code ' || r.chapter_code || ' is not known; the row was skipped.',
          'Кодът на обител ' || r.chapter_code || ' не е известен; редът е пропуснат.');
      elsif internal.age_on(r.birth_date, v_now::date) < 18 and r.parental_consent_date is null then
        v_action := 'skip';
        perform internal.registry_open_exception(p_import_id, 'missing_consent', r.external_ref, r.dem_id, r.position_code, r.chapter_code,
          'A minor has no parental consent date; the row was skipped.',
          'Непълнолетен член няма дата на съгласие от родител; редът е пропуснат.');
      elsif r.registry_status = 'left' then
        v_action := 'left';
        v_left := v_left + 1;
        perform internal.registry_open_exception(p_import_id, 'left_registry', r.external_ref, r.dem_id, r.position_code, r.chapter_code,
          'The registry marks this member as having left; nothing was changed for the account.',
          'Регистърът отбелязва, че членът е напуснал; профилът не е променян.');
      else
        if not v_has_existing then
          v_action := 'import';
          v_imported := v_imported + 1;
        elsif (v_existing.chapter_code, v_existing.member_type, v_existing.position_code, v_existing.position_title_en,
               v_existing.position_title_bg, v_existing.registry_status)
              is not distinct from (r.chapter_code, r.member_type, r.position_code, r.position_title_en, r.position_title_bg, r.registry_status) then
          v_action := 'unchanged';
          v_unchanged := v_unchanged + 1;
        else
          v_action := 'update';
          v_updated := v_updated + 1;
        end if;
        if r.position_code is not null and not exists (select 1 from public.position_role_mappings pm where pm.position_code = r.position_code) then
          perform internal.registry_open_exception(p_import_id, 'unmapped_position', r.external_ref, r.dem_id, r.position_code, r.chapter_code,
            'The position code ' || r.position_code || ' has no role mapping.',
            'Кодът на длъжността ' || r.position_code || ' няма съпоставена роля.');
        end if;
        if v_has_member and v_member.chapter_id <> v_chapter then
          perform internal.registry_open_exception(p_import_id, 'conflict', r.external_ref, r.dem_id, r.position_code, r.chapter_code,
            'The chapter in the registry differs from the chapter of the member.',
            'Обителта в регистъра се различава от обителта на члена.');
        end if;
      end if;
      update public.registry_import_rows x
         set plan_action = v_action,
             matched_user_id = case when v_has_member then v_member.user_id else null end,
             identity_key = internal.registry_identity_key(r.dem_id, r.birth_date, r.last_name),
             plan = pg_catalog.jsonb_build_object('action', v_action)
       where x.import_id = r.import_id and x.row_no = r.row_no;
    end loop;
  end if;
  select count(*)::int into v_exceptions from public.registry_exceptions e where e.import_id = p_import_id and e.status = 'open';
  if v_replay then
    v_counts := v_imp.counts;
    v_hash := v_imp.plan_hash;
  else
    v_counts := pg_catalog.jsonb_build_object('imported', v_imported, 'updated', v_updated, 'unchanged', v_unchanged, 'deactivated', v_left);
    v_hash := internal.registry_plan_hash(p_import_id);
    update public.registry_imports set status = 'validated', plan_hash = v_hash, counts = v_counts where id = p_import_id;
    perform internal.audit_append('sync.validated', 'sync_job', p_import_id::text, null, null, 'admin.audit.importValidated',
      pg_catalog.jsonb_build_object('rows', v_imp.row_count, 'exceptions', v_exceptions),
      pg_catalog.jsonb_build_object('importId', p_import_id, 'rowCount', v_imp.row_count, 'exceptionCount', v_exceptions),
      null, false, p_request_id);
    -- Decision 29: a checked import that waits for a system administrator notifies them, once (first validation only).
    if v_first and not app.can_anywhere('system.manage') then
      perform internal.notify_users(internal.audience_with_permission('system.manage', null), 'system', 'admin.notifications.importWaiting',
        pg_catalog.jsonb_build_object('rows', v_imp.row_count, 'exceptions', v_exceptions),
        pg_catalog.jsonb_build_object('entityType', 'sync_job', 'entityId', p_import_id::text, 'to', '/admin/sync'),
        v_uid, 'registry-import-waiting:' || p_import_id::text);
    end if;
  end if;
  return pg_catalog.jsonb_build_object('importId', p_import_id, 'planHash', v_hash, 'counts', v_counts, 'exceptionCount', v_exceptions);
end $$;

create or replace function public.registry_import_apply(p_import_id uuid, p_plan_hash text, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid;
  v_replay boolean;
  v_imp public.registry_imports%rowtype;
  v_now timestamptz := internal.now();
  r public.registry_import_rows%rowtype;
  v_prev public.registry_people%rowtype;
  v_had_prev boolean;
  v_chapter uuid;
  v_level text;
  v_res jsonb;
  v_user uuid;
  v_notify uuid[] := '{}';
  v_title text;
  v_exceptions int;
  v_state text;
begin
  v_uid := internal.registry_gate('integration.manage');
  if not app.can_anywhere('system.manage') then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  v_replay := internal.audit_replay(v_uid, p_request_id, 'sync.completed');
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('registry_apply'));
  select * into v_imp from public.registry_imports i where i.id = p_import_id for update;
  if not found then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if v_replay then
    return internal.registry_result_json(p_import_id);
  end if;
  if v_imp.status <> 'validated' or v_imp.plan_hash is distinct from p_plan_hash
     or v_imp.plan_hash is distinct from internal.registry_plan_hash(p_import_id) then
    perform internal.raise_conflict('admin.errors.planStale');
  end if;
  begin
    update public.registry_imports set status = 'applying' where id = p_import_id;
    for r in select * from public.registry_import_rows x
              where x.import_id = p_import_id and x.plan_action in ('import', 'update', 'unchanged', 'left') order by x.row_no loop
      select * into v_prev from public.registry_people p where p.dem_id = r.dem_id;
      v_had_prev := found;
      select c.chapter_id into v_chapter from public.registry_chapter_codes c where c.code = r.chapter_code;
      v_level := case when exists (select 1 from public.position_role_mappings pm
                                    where pm.position_code = r.position_code and pm.active and pm.scope_level in ('national', 'system'))
                        or r.position_code like 'NAT\_%' then 'national'
                      when r.position_code is null then null else 'chapter' end;
      insert into public.registry_people (dem_id, external_ref, chapter_code, chapter_id, member_type, position_code, position_title_en,
                                          position_title_bg, position_level, position_chapter_id, registry_status, identity_key,
                                          first_seen_import, last_seen_import, imported_at)
      values (r.dem_id, r.external_ref, r.chapter_code, v_chapter, r.member_type, r.position_code, r.position_title_en,
              r.position_title_bg, v_level, case when v_level = 'chapter' then v_chapter else null end, r.registry_status,
              r.identity_key, p_import_id, p_import_id, v_now)
      on conflict (dem_id) do update
         set external_ref = excluded.external_ref, chapter_code = excluded.chapter_code, chapter_id = excluded.chapter_id,
             member_type = excluded.member_type, position_code = excluded.position_code,
             position_title_en = excluded.position_title_en, position_title_bg = excluded.position_title_bg,
             position_level = excluded.position_level, position_chapter_id = excluded.position_chapter_id,
             registry_status = excluded.registry_status, identity_key = excluded.identity_key,
             last_seen_import = excluded.last_seen_import, imported_at = excluded.imported_at;
      select m.user_id into v_user from public.members m where upper(m.dem_id) = r.dem_id;
      if v_user is null then
        continue;
      end if;
      if v_had_prev and v_prev.position_code is distinct from r.position_code then
        insert into public.registry_import_changes (import_id, user_id, kind, from_code, to_code)
        values (p_import_id, v_user, 'position', v_prev.position_code, r.position_code);
        v_notify := v_notify || v_user;
      elsif not v_had_prev and r.position_code is not null then
        insert into public.registry_import_changes (import_id, user_id, kind, from_code, to_code)
        values (p_import_id, v_user, 'position', null, r.position_code);
        v_notify := v_notify || v_user;
      end if;
      if r.plan_action <> 'left' then
        v_res := internal.apply_mapped_role(v_user, p_import_id, v_uid);
        if (v_res ->> 'changed')::boolean then
          insert into public.registry_import_changes (import_id, user_id, kind, from_role, to_role, scope_level, chapter_ids, mapping_id)
          values (p_import_id, v_user, 'role', v_res ->> 'fromRole', v_res ->> 'toRole', v_res ->> 'scopeLevel',
                  case when v_res -> 'chapterIds' = 'null'::jsonb or v_res -> 'chapterIds' is null then null
                       else (select array_agg(x::uuid) from pg_catalog.jsonb_array_elements_text(v_res -> 'chapterIds') x) end,
                  internal.try_uuid(v_res ->> 'mappingId'));
          v_notify := v_notify || v_user;
        end if;
      end if;
    end loop;
    select count(*)::int into v_exceptions from public.registry_exceptions e where e.import_id = p_import_id and e.status = 'open';
    update public.registry_imports
       set status = 'applied', applied_by = v_uid, applied_at = v_now, purge_after = v_now + interval '30 days'
     where id = p_import_id
    returning * into v_imp;
    perform internal.audit_append('sync.completed', 'sync_job', p_import_id::text, null, null, 'messages.audit.syncCompleted',
      pg_catalog.jsonb_build_object('updated', coalesce((v_imp.counts ->> 'updated')::int, 0) + coalesce((v_imp.counts ->> 'imported')::int, 0),
                                    'errors', 0, 'exceptions', v_exceptions),
      pg_catalog.jsonb_build_object('importId', p_import_id, 'counts', v_imp.counts, 'exceptionCount', v_exceptions),
      null, false, p_request_id);
    for v_user in select distinct u from unnest(v_notify) u loop
      select coalesce(p.position_title_en, p.position_code, '') into v_title
        from public.members m join public.registry_people p on p.dem_id = upper(m.dem_id) where m.user_id = v_user;
      perform internal.notify_users(array[v_user], 'chapter', 'messages.notifications.positionUpdated',
        pg_catalog.jsonb_build_object('position', coalesce(v_title, '')), null, v_uid);
    end loop;
    perform internal.notify_users(array[v_uid], 'system', 'admin.notifications.importSucceeded',
      pg_catalog.jsonb_build_object('imported', coalesce((v_imp.counts ->> 'imported')::int, 0),
                                    'updated', coalesce((v_imp.counts ->> 'updated')::int, 0), 'exceptions', v_exceptions));
  exception when others then
    -- the block above is rolled back; a second statement records the failure
    get stacked diagnostics v_state = returned_sqlstate;
    update public.registry_imports
       set status = 'failed',
           errors = pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
             'externalRef', '', 'code', v_state,
             'message', internal.loc('The import could not be applied; nothing was changed.', 'Импортът не можа да бъде приложен; нищо не е променено.')))
     where id = p_import_id;
    perform internal.audit_append('sync.failed', 'sync_job', p_import_id::text, null, null, 'admin.audit.importFailed',
      pg_catalog.jsonb_build_object('code', v_state), pg_catalog.jsonb_build_object('importId', p_import_id, 'code', v_state),
      null, false, p_request_id);
  end;
  return internal.registry_result_json(p_import_id);
end $$;

create or replace function public.resolve_registry_exception(
  p_id uuid, p_action text, p_note text, p_mapping_id uuid default null, p_chapter_id uuid default null,
  p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid;
  v_replay boolean;
  v_note text := btrim(coalesce(p_note, ''));
  e public.registry_exceptions%rowtype;
  v_map public.position_role_mappings%rowtype;
  v_user uuid;
begin
  v_uid := internal.registry_gate('integration.manage');
  v_replay := internal.audit_replay(v_uid, p_request_id, 'sync.exception_resolved');
  if char_length(v_note) not between 1 and 1000 then
    perform internal.raise_validation('validation.required', pg_catalog.jsonb_build_object('note', 'invalid'));
  end if;
  if p_action is null or p_action not in ('map_position', 'merge_records', 'assign_chapter', 'accept_external', 'keep_local', 'manual') then
    perform internal.raise_validation('validation.selectOption', pg_catalog.jsonb_build_object('action', 'invalid'));
  end if;
  if p_action = 'map_position' and not app.can_anywhere('system.manage') then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  select * into e from public.registry_exceptions x where x.id = p_id for update;
  if not found then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if v_replay then
    return internal.registry_exception_json(e);
  end if;
  if e.status <> 'open' then
    perform internal.raise_conflict('admin.errors.exceptionClosed');
  end if;
  -- an identity mismatch is never turned into a role: only a manual decision or keeping the local record
  if e.kind = 'identity_mismatch' and p_action not in ('manual', 'keep_local') then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('action', 'invalid'));
  end if;
  if p_action = 'map_position' then
    select * into v_map from public.position_role_mappings m where m.id = p_mapping_id and m.active;
    if not found or v_map.position_code is distinct from e.position_code then
      perform internal.raise_validation('admin.errors.mappingMismatch', pg_catalog.jsonb_build_object('mappingId', 'mismatch'));
    end if;
    select m.user_id into v_user from public.members m where upper(m.dem_id) = upper(e.dem_id);
    if v_user is not null then
      perform internal.apply_mapped_role(v_user, e.import_id, v_uid);
    end if;
  elsif p_action = 'assign_chapter' then
    if e.chapter_code is null or e.chapter_code !~ '^[A-Z0-9_-]{2,32}$'
       or not exists (select 1 from public.chapters c where c.id = p_chapter_id) then
      perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('chapterId', 'invalid'));
    end if;
    begin
      insert into public.registry_chapter_codes (code, chapter_id, created_by) values (e.chapter_code, p_chapter_id, v_uid);
    exception when unique_violation then
      perform internal.raise_conflict('admin.errors.chapterCodeTaken');
    end;
    -- the code table is guarded by its own key: one audit row per key
    perform internal.audit_append('sync.exception_resolved', 'sync_exception', e.chapter_code, p_chapter_id, null,
      'messages.audit.exceptionResolved', pg_catalog.jsonb_build_object('ref', e.external_ref, 'note', v_note),
      pg_catalog.jsonb_build_object('exceptionId', e.id, 'chapterCode', e.chapter_code, 'chapterId', p_chapter_id));
  end if;
  update public.registry_exceptions
     set status = 'resolved', resolution_action = p_action, resolution_note = v_note, resolved_by = v_uid,
         resolved_at = internal.now(), resolution_mapping_id = case when p_action = 'map_position' then p_mapping_id else null end
   where id = p_id
  returning * into e;
  perform internal.audit_append('sync.exception_resolved', 'sync_exception', p_id::text, null, null, 'messages.audit.exceptionResolved',
    pg_catalog.jsonb_build_object('ref', e.external_ref, 'note', v_note),
    pg_catalog.jsonb_build_object('exceptionId', p_id, 'kind', e.kind, 'action', p_action, 'mappingId', e.resolution_mapping_id),
    null, false, p_request_id);
  return internal.registry_exception_json(e);
end $$;
