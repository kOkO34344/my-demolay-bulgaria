-- Registry import (replaces the mock's runDemoSync). The CSV is parsed outside the database (browser or
-- edge function, M4) and staged here in batches; the file itself is never stored (only name and SHA-256).
-- Flow: registry_import_create -> registry_import_stage (batches of up to 500) -> registry_import_validate
-- (builds the plan, raises exceptions, fixes plan_hash) -> registry_import_apply (stale plan = PT409) or
-- registry_import_discard. Apply never creates accounts, never edits members and never suspends anyone.
-- Every RPC here needs integration.manage (system only); the reads need integration.read.
-- Exceptions carry codes and generic text only (never an e-mail, phone, username or birth date).

-- ---------------------------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------------------------
create function internal.registry_gate(p_permission text) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := internal.admin_caller();
begin
  if not app.can_anywhere(p_permission) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  return v_uid;
end $$;

-- sha256 over the normalised plan, the active mappings and the chapter codes: any change to one of
-- them between validate and apply makes the plan stale.
create function internal.registry_plan_hash(p_import uuid) returns text
language sql stable security definer set search_path = '' as $$
  select pg_catalog.encode(sha256(pg_catalog.convert_to(
    coalesce((select pg_catalog.string_agg(
                pg_catalog.concat_ws('|', r.row_no, r.dem_id, coalesce(r.plan_action, ''), r.chapter_code, coalesce(r.position_code, ''),
                                     r.member_type, r.registry_status, pg_catalog.encode(r.identity_key, 'hex')),
                E'\n' order by r.row_no)
                from public.registry_import_rows r where r.import_id = p_import), '')
    || E'\n#mappings\n'
    || coalesce((select pg_catalog.string_agg(
                  pg_catalog.concat_ws('|', m.id, m.position_code, coalesce(m.role, ''), m.scope_level, m.priority, internal.iso(m.updated_at)),
                  E'\n' order by m.id)
                  from public.position_role_mappings m where m.active), '')
    || E'\n#chapters\n'
    || coalesce((select pg_catalog.string_agg(c.code || '|' || c.chapter_id::text, E'\n' order by c.code)
                  from public.registry_chapter_codes c), ''), 'utf8')), 'hex')
$$;

create function internal.registry_job_json(p_i public.registry_imports) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'id', p_i.id, 'filename', p_i.filename, 'status', p_i.status, 'rowCount', p_i.row_count,
    'uploadedBy', case when p_i.uploaded_by is null then null else internal.person_ref(p_i.uploaded_by) end,
    'uploadedAt', internal.iso(p_i.uploaded_at),
    'appliedAt', case when p_i.applied_at is null then null else internal.iso(p_i.applied_at) end,
    'counts', pg_catalog.jsonb_build_object(
      'imported', coalesce((p_i.counts ->> 'imported')::int, 0), 'updated', coalesce((p_i.counts ->> 'updated')::int, 0),
      'unchanged', coalesce((p_i.counts ->> 'unchanged')::int, 0), 'deactivated', coalesce((p_i.counts ->> 'deactivated')::int, 0)))
$$;

-- SyncResult-shaped result of an applied (or failed) import; display names come from person_ref.
create function internal.registry_result_json(p_import uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'jobId', i.id,
    'counts', (internal.registry_job_json(i)) -> 'counts',
    'errors', i.errors,
    'positionChanges', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'userId', c.user_id, 'displayName', (internal.person_ref(c.user_id)) -> 'displayName',
        'fromCode', c.from_code, 'toCode', c.to_code,
        'fromTitle', (select internal.loc(pm.position_title_en, pm.position_title_bg) from public.position_role_mappings pm
                       where pm.position_code = c.from_code order by pm.active desc, pm.priority desc, pm.id limit 1),
        'toTitle', (select internal.loc(pm.position_title_en, pm.position_title_bg) from public.position_role_mappings pm
                     where pm.position_code = c.to_code order by pm.active desc, pm.priority desc, pm.id limit 1))
        order by c.created_at, c.id)
        from public.registry_import_changes c where c.import_id = i.id and c.kind = 'position'), '[]'::jsonb),
    'roleChanges', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'userId', c.user_id, 'displayName', (internal.person_ref(c.user_id)) -> 'displayName',
        'fromRole', c.from_role, 'toRole', c.to_role,
        'scope', case when c.scope_level is null then null else internal.scope_json(c.scope_level, c.chapter_ids) end,
        'mappingId', c.mapping_id)
        order by c.created_at, c.id)
        from public.registry_import_changes c where c.import_id = i.id and c.kind = 'role'), '[]'::jsonb))
    from public.registry_imports i where i.id = p_import
$$;

create function internal.registry_exception_json(p_e public.registry_exceptions) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'id', p_e.id, 'jobId', p_e.import_id, 'kind', p_e.kind, 'externalRef', p_e.external_ref, 'details', p_e.details,
    'status', p_e.status,
    'resolution', case when p_e.status = 'open' then null else pg_catalog.jsonb_build_object(
      'action', p_e.resolution_action, 'note', p_e.resolution_note, 'resolvedBy', p_e.resolved_by,
      'resolvedAt', internal.iso(p_e.resolved_at), 'mappingId', p_e.resolution_mapping_id) end,
    'createdAt', internal.iso(p_e.created_at))
$$;

-- Removes staged rows of discarded imports and rows past purge_after. The pg_cron schedule is M4's.
create function internal.purge_registry_rows() returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_n int;
begin
  delete from public.registry_import_rows r
   where r.import_id in (select i.id from public.registry_imports i
                          where i.status = 'discarded' or (i.purge_after is not null and i.purge_after < internal.now()));
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Import lifecycle
-- ---------------------------------------------------------------------------------------------
create function public.registry_import_create(p_filename text, p_sha256 text, p_row_count int, p_request_id uuid default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid;
  v_replay boolean;
  v_id uuid;
  v_name text := btrim(coalesce(p_filename, ''));
begin
  v_uid := internal.registry_gate('integration.manage');
  v_replay := internal.audit_replay(v_uid, p_request_id, 'sync.started');
  if char_length(v_name) not between 1 and 200 then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('filename', 'invalid'));
  end if;
  if p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$' then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('sha256', 'invalid'));
  end if;
  if p_row_count is null or p_row_count not between 0 and 5000 then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('rowCount', 'invalid'));
  end if;
  if v_replay then
    select a.entity_id::uuid into v_id from public.audit_log a where a.actor_id = v_uid and a.request_id = p_request_id;
    return v_id;
  end if;
  begin
    insert into public.registry_imports (filename, file_sha256, uploaded_by, row_count)
    values (v_name, p_sha256, v_uid, p_row_count)
    returning id into v_id;
  exception when unique_violation then
    perform internal.raise_conflict('admin.errors.importRunning');
  end;
  perform internal.audit_append('sync.started', 'sync_job', v_id::text, null, null, 'admin.audit.importStarted', '{}',
    pg_catalog.jsonb_build_object('importId', v_id, 'filename', v_name, 'rowCount', p_row_count), null, false, p_request_id);
  return v_id;
end $$;

-- Stages up to 500 rows. Only the documented keys are accepted, so e-mail, phone and address can
-- never be staged. Rows: rowNo, externalRef, demId, firstName, lastName, birthDate, chapterCode,
-- positionCode, positionTitleEn, positionTitleBg, memberType, parentalConsentDate, registryStatus.
create function public.registry_import_stage(p_import_id uuid, p_rows jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid;
  v_imp public.registry_imports%rowtype;
  v_allowed constant text[] := array['rowNo', 'externalRef', 'demId', 'firstName', 'lastName', 'birthDate', 'chapterCode',
                                     'positionCode', 'positionTitleEn', 'positionTitleBg', 'memberType', 'parentalConsentDate',
                                     'registryStatus'];
  v_required constant text[] := array['rowNo', 'externalRef', 'demId', 'firstName', 'lastName', 'birthDate', 'chapterCode',
                                      'memberType', 'registryStatus'];
  v_row jsonb;
  v_key text;
  v_birth date;
  v_consent date;
  v_n int := 0;
  v_have int;
begin
  v_uid := internal.registry_gate('integration.manage');
  select * into v_imp from public.registry_imports i where i.id = p_import_id for update;
  if not found then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if v_imp.status <> 'staging' then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'invalid_transition');
  end if;
  if p_rows is null or pg_catalog.jsonb_typeof(p_rows) <> 'array' or pg_catalog.jsonb_array_length(p_rows) > 500 then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('rows', 'invalid'));
  end if;
  select count(*)::int into v_have from public.registry_import_rows r where r.import_id = p_import_id;
  if v_have + pg_catalog.jsonb_array_length(p_rows) > v_imp.row_count then
    perform internal.raise_validation('admin.errors.rowCountExceeded', pg_catalog.jsonb_build_object('rows', 'tooMany'));
  end if;
  for v_row in select e from pg_catalog.jsonb_array_elements(p_rows) e loop
    if pg_catalog.jsonb_typeof(v_row) <> 'object' then
      perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('rows', 'invalid'));
    end if;
    for v_key in select k from pg_catalog.jsonb_object_keys(v_row) k loop
      if not (v_key = any (v_allowed)) then
        perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('field', v_key));
      end if;
    end loop;
    foreach v_key in array v_required loop
      if pg_catalog.jsonb_typeof(v_row -> v_key) is distinct from (case when v_key = 'rowNo' then 'number' else 'string' end) then
        perform internal.raise_validation('validation.required', pg_catalog.jsonb_build_object('field', v_key));
      end if;
    end loop;
    v_birth := internal.try_date(v_row ->> 'birthDate');
    v_consent := case when pg_catalog.jsonb_typeof(v_row -> 'parentalConsentDate') = 'string' then internal.try_date(v_row ->> 'parentalConsentDate') else null end;
    if v_birth is null or (pg_catalog.jsonb_typeof(v_row -> 'parentalConsentDate') = 'string' and v_consent is null) then
      perform internal.raise_validation('validation.invalidDate', pg_catalog.jsonb_build_object('field', 'date'));
    end if;
    begin
      insert into public.registry_import_rows (import_id, row_no, external_ref, dem_id, first_name, last_name, birth_date, chapter_code,
                                               position_code, position_title_en, position_title_bg, member_type, parental_consent_date,
                                               registry_status)
      values (p_import_id, (v_row ->> 'rowNo')::int, btrim(v_row ->> 'externalRef'), upper(btrim(v_row ->> 'demId')),
              btrim(v_row ->> 'firstName'), btrim(v_row ->> 'lastName'), v_birth, upper(btrim(v_row ->> 'chapterCode')),
              nullif(upper(btrim(v_row ->> 'positionCode')), ''), nullif(btrim(v_row ->> 'positionTitleEn'), ''),
              nullif(btrim(v_row ->> 'positionTitleBg'), ''), v_row ->> 'memberType', v_consent, v_row ->> 'registryStatus');
    exception
      when unique_violation then
        perform internal.raise_validation('admin.errors.duplicateRow', pg_catalog.jsonb_build_object('rowNo', 'duplicate'));
      when check_violation or invalid_text_representation or numeric_value_out_of_range then
        perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('rows', 'invalid'));
    end;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

create function public.registry_import_validate(p_import_id uuid, p_request_id uuid default null) returns jsonb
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
  end if;
  return pg_catalog.jsonb_build_object('importId', p_import_id, 'planHash', v_hash, 'counts', v_counts, 'exceptionCount', v_exceptions);
end $$;

create function public.registry_import_apply(p_import_id uuid, p_plan_hash text, p_request_id uuid default null) returns jsonb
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

create function public.registry_import_discard(p_import_id uuid, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid;
  v_replay boolean;
  v_imp public.registry_imports%rowtype;
begin
  v_uid := internal.registry_gate('integration.manage');
  v_replay := internal.audit_replay(v_uid, p_request_id, 'sync.discarded');
  select * into v_imp from public.registry_imports i where i.id = p_import_id for update;
  if not found then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if not v_replay then
    if v_imp.status not in ('staging', 'validated') then
      perform internal.raise_forbidden('dbCore.errors.forbidden', 'invalid_transition');
    end if;
    delete from public.registry_import_rows where import_id = p_import_id;
    delete from public.registry_exceptions e where e.import_id = p_import_id and e.status = 'open';
    update public.registry_imports set status = 'discarded', plan_hash = null where id = p_import_id;
    perform internal.audit_append('sync.discarded', 'sync_job', p_import_id::text, null, null, 'admin.audit.importDiscarded', '{}',
      pg_catalog.jsonb_build_object('importId', p_import_id), null, false, p_request_id);
  end if;
  return pg_catalog.jsonb_build_object('id', p_import_id, 'status', 'discarded');
end $$;

-- ---------------------------------------------------------------------------------------------
-- Exceptions
-- ---------------------------------------------------------------------------------------------
create function public.resolve_registry_exception(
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

create function public.ignore_registry_exception(p_id uuid, p_note text, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid;
  v_replay boolean;
  v_note text := btrim(coalesce(p_note, ''));
  e public.registry_exceptions%rowtype;
begin
  v_uid := internal.registry_gate('integration.manage');
  v_replay := internal.audit_replay(v_uid, p_request_id, 'sync.exception_ignored');
  if char_length(v_note) not between 1 and 1000 then
    perform internal.raise_validation('validation.required', pg_catalog.jsonb_build_object('note', 'invalid'));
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
  update public.registry_exceptions
     set status = 'ignored', resolution_note = v_note, resolved_by = v_uid, resolved_at = internal.now()
   where id = p_id
  returning * into e;
  perform internal.audit_append('sync.exception_ignored', 'sync_exception', p_id::text, null, null, 'messages.audit.exceptionIgnored',
    pg_catalog.jsonb_build_object('ref', e.external_ref, 'note', v_note),
    pg_catalog.jsonb_build_object('exceptionId', p_id, 'kind', e.kind), null, false, p_request_id);
  return internal.registry_exception_json(e);
end $$;

-- ---------------------------------------------------------------------------------------------
-- Reads (integration.read; exact-key camelCase jsonb; no e-mail, username, birth date or DeM ID)
-- ---------------------------------------------------------------------------------------------
create function public.registry_status() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid;
  i public.registry_imports%rowtype;
begin
  v_uid := internal.registry_gate('integration.read');
  select * into i from public.registry_imports x where x.status <> 'discarded' order by x.uploaded_at desc, x.id limit 1;
  return pg_catalog.jsonb_build_object(
    'lastImportAt', case when i.id is null then null else internal.iso(coalesce(i.applied_at, i.uploaded_at)) end,
    'lastImportStatus', i.status,
    'importedMemberCount', (select count(*)::int from public.registry_people),
    'openExceptionCount', (select count(*)::int from public.registry_exceptions e where e.status = 'open'));
end $$;

create function public.list_registry_imports() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid;
begin
  v_uid := internal.registry_gate('integration.read');
  return coalesce((select pg_catalog.jsonb_agg(internal.registry_job_json(i) order by i.uploaded_at desc, i.id)
                     from (select * from public.registry_imports x order by x.uploaded_at desc, x.id limit 100) i), '[]'::jsonb);
end $$;

create function public.get_registry_import(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid;
  i public.registry_imports%rowtype;
begin
  v_uid := internal.registry_gate('integration.read');
  select * into i from public.registry_imports x where x.id = p_id;
  if not found then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  return pg_catalog.jsonb_build_object(
    'job', internal.registry_job_json(i),
    'result', case when i.status in ('applied', 'failed') then internal.registry_result_json(i.id) else null end,
    'exceptions', coalesce((select pg_catalog.jsonb_agg(internal.registry_exception_json(e) order by e.created_at, e.id)
                              from public.registry_exceptions e where e.import_id = i.id), '[]'::jsonb));
end $$;

create function public.list_registry_exceptions(p_status text default null, p_kind text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid;
begin
  v_uid := internal.registry_gate('integration.read');
  if p_status is not null and p_status not in ('open', 'resolved', 'ignored', 'all') then
    perform internal.raise_validation('validation.selectOption', pg_catalog.jsonb_build_object('status', 'invalid'));
  end if;
  if p_kind is not null and p_kind not in ('unmapped_position', 'duplicate_member', 'unknown_chapter', 'conflict', 'left_registry',
                                          'missing_consent', 'identity_mismatch', 'all') then
    perform internal.raise_validation('validation.selectOption', pg_catalog.jsonb_build_object('kind', 'invalid'));
  end if;
  return coalesce((
    select pg_catalog.jsonb_agg(internal.registry_exception_json(e) order by e.created_at desc, e.id)
      from (select * from public.registry_exceptions x
             where (p_status is null or p_status = 'all' or x.status = p_status)
               and (p_kind is null or p_kind = 'all' or x.kind = p_kind)
             order by x.created_at desc, x.id limit 500) e), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------------------------
revoke all on function internal.registry_gate(text), internal.registry_plan_hash(uuid), internal.registry_job_json(public.registry_imports),
  internal.registry_result_json(uuid), internal.registry_exception_json(public.registry_exceptions),
  internal.purge_registry_rows() from public, anon, authenticated;
revoke all on function public.registry_import_create(text, text, int, uuid), public.registry_import_stage(uuid, jsonb),
  public.registry_import_validate(uuid, uuid), public.registry_import_apply(uuid, text, uuid),
  public.registry_import_discard(uuid, uuid),
  public.resolve_registry_exception(uuid, text, text, uuid, uuid, uuid), public.ignore_registry_exception(uuid, text, uuid),
  public.registry_status(), public.list_registry_imports(), public.get_registry_import(uuid),
  public.list_registry_exceptions(text, text) from public, anon;
grant execute on function public.registry_import_create(text, text, int, uuid), public.registry_import_stage(uuid, jsonb),
  public.registry_import_validate(uuid, uuid), public.registry_import_apply(uuid, text, uuid),
  public.registry_import_discard(uuid, uuid),
  public.resolve_registry_exception(uuid, text, text, uuid, uuid, uuid), public.ignore_registry_exception(uuid, text, uuid),
  public.registry_status(), public.list_registry_imports(), public.get_registry_import(uuid),
  public.list_registry_exceptions(text, text) to authenticated;
