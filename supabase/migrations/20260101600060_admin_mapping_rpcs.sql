-- Position-to-role mappings: create, update and delete (role.mapping.manage, system scope only, so a
-- chapter or national role gets PT403), the explicit reapply step, and the two read RPCs that feed the
-- mapping screen. There is no automatic re-application after an edit: privilege changes are explicit
-- (open question Q-M1). A mapping can never mint a system administrator.

create function internal.mapping_json(p_m public.position_role_mappings) returns jsonb
language sql stable set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'id', p_m.id, 'positionCode', p_m.position_code,
    'positionTitle', internal.loc(p_m.position_title_en, p_m.position_title_bg),
    'role', p_m.role, 'scopeLevel', p_m.scope_level, 'priority', p_m.priority, 'active', p_m.active,
    'notes', coalesce(p_m.notes, ''), 'updatedAt', internal.iso(p_m.updated_at), 'updatedBy', p_m.updated_by)
$$;

-- Validates a PositionMappingInput-shaped jsonb (camelCase) and returns its parts.
create function internal.parse_mapping_input(
  p_input jsonb, out position_code text, out title_en text, out title_bg text, out role text,
  out scope_level text, out priority int, out active boolean, out notes text)
language plpgsql stable set search_path = '' as $$
declare
  v_role app.roles%rowtype;
  v_prio numeric;
begin
  if p_input is null or pg_catalog.jsonb_typeof(p_input) <> 'object' then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('input', 'object'));
  end if;
  position_code := upper(btrim(coalesce(p_input ->> 'positionCode', '')));
  if position_code !~ '^[A-Z][A-Z0-9_]{1,63}$' then
    perform internal.raise_validation('messages.validation.positionCodeFormat', pg_catalog.jsonb_build_object('positionCode', 'invalid'));
  end if;
  title_en := btrim(coalesce(p_input -> 'positionTitle' ->> 'en', ''));
  title_bg := btrim(coalesce(p_input -> 'positionTitle' ->> 'bg', ''));
  if title_en = '' or title_bg = '' then
    perform internal.raise_validation('validation.required', pg_catalog.jsonb_build_object('positionTitle', 'required'));
  end if;
  if char_length(title_en) > 160 or char_length(title_bg) > 160 then
    perform internal.raise_validation('validation.tooLong', pg_catalog.jsonb_build_object('positionTitle', pg_catalog.jsonb_build_object('count', 160)));
  end if;
  if not (p_input ? 'role') then
    perform internal.raise_validation('validation.required', pg_catalog.jsonb_build_object('role', 'required'));
  end if;
  role := case when pg_catalog.jsonb_typeof(p_input -> 'role') = 'null' then null else p_input ->> 'role' end;
  scope_level := p_input ->> 'scopeLevel';
  if scope_level is null or scope_level not in ('chapter', 'multi_chapter', 'national', 'system') then
    perform internal.raise_validation('validation.selectOption', pg_catalog.jsonb_build_object('scopeLevel', 'invalid'));
  end if;
  if role is not null then
    -- an import file can never mint a system administrator (also a CHECK of the table)
    if role = 'sysadmin' then
      perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('role', 'sysadmin'));
    end if;
    select * into v_role from app.roles r where r.code = role;
    if not found then
      perform internal.raise_validation('validation.selectOption', pg_catalog.jsonb_build_object('role', 'invalid'));
    end if;
    if not (scope_level = any (v_role.allowed_scope_levels)) then
      perform internal.raise_validation('dbCore.errors.invalidScope', pg_catalog.jsonb_build_object('scopeLevel', 'invalid'));
    end if;
  end if;
  if pg_catalog.jsonb_typeof(p_input -> 'priority') is distinct from 'number' then
    perform internal.raise_validation('validation.invalidNumber', pg_catalog.jsonb_build_object('priority', 'invalid'));
  end if;
  v_prio := (p_input ->> 'priority')::numeric;
  if v_prio <> trunc(v_prio) or v_prio < 0 or v_prio > 1000 then
    perform internal.raise_validation('validation.invalidNumber', pg_catalog.jsonb_build_object('priority', 'invalid'));
  end if;
  priority := v_prio::int;
  if pg_catalog.jsonb_typeof(p_input -> 'active') is distinct from 'boolean' then
    perform internal.raise_validation('validation.required', pg_catalog.jsonb_build_object('active', 'required'));
  end if;
  active := (p_input ->> 'active')::boolean;
  notes := case when pg_catalog.jsonb_typeof(p_input -> 'notes') = 'string' then nullif(btrim(p_input ->> 'notes'), '') else null end;
  if char_length(coalesce(notes, '')) > 500 then
    perform internal.raise_validation('validation.tooLong', pg_catalog.jsonb_build_object('notes', pg_catalog.jsonb_build_object('count', 500)));
  end if;
end $$;

create function public.create_position_mapping(p_input jsonb, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid;
  v_replay boolean;
  v_in record;
  v_row public.position_role_mappings%rowtype;
begin
  v_uid := internal.admin_caller();
  v_replay := internal.audit_replay(v_uid, p_request_id, 'mapping.created');
  if not app.can_anywhere('role.mapping.manage') then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  select * into v_in from internal.parse_mapping_input(p_input);
  if v_replay then
    select m.* into v_row from public.position_role_mappings m
     join public.audit_log a on a.entity_type = 'position_mapping' and a.entity_id = m.id::text
     where a.actor_id = v_uid and a.request_id = p_request_id;
    return internal.mapping_json(v_row);
  end if;
  begin
    insert into public.position_role_mappings (position_code, position_title_en, position_title_bg, role, scope_level, priority, active, notes, updated_by)
    values (v_in.position_code, v_in.title_en, v_in.title_bg, v_in.role, v_in.scope_level, v_in.priority, v_in.active, v_in.notes, v_uid)
    returning * into v_row;
  exception
    when unique_violation then
      perform internal.raise_conflict('admin.errors.mappingDuplicate');
    when check_violation then
      perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('input', 'invalid'));
  end;
  perform internal.audit_append('mapping.created', 'position_mapping', v_row.id::text, null, null,
    'messages.audit.mappingCreated',
    pg_catalog.jsonb_build_object('position', v_row.position_code, 'role', coalesce(v_row.role, '')),
    pg_catalog.jsonb_build_object('positionCode', v_row.position_code, 'role', v_row.role, 'scopeLevel', v_row.scope_level, 'active', v_row.active),
    null, false, p_request_id);
  return internal.mapping_json(v_row);
end $$;

create function public.update_position_mapping(p_id uuid, p_input jsonb, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid;
  v_replay boolean;
  v_in record;
  v_row public.position_role_mappings%rowtype;
begin
  v_uid := internal.admin_caller();
  v_replay := internal.audit_replay(v_uid, p_request_id, 'mapping.updated');
  if not app.can_anywhere('role.mapping.manage') then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  select * into v_row from public.position_role_mappings m where m.id = p_id for update;
  if not found then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  select * into v_in from internal.parse_mapping_input(p_input);
  if not v_replay then
    begin
      update public.position_role_mappings
         set position_code = v_in.position_code, position_title_en = v_in.title_en, position_title_bg = v_in.title_bg,
             role = v_in.role, scope_level = v_in.scope_level, priority = v_in.priority, active = v_in.active,
             notes = v_in.notes, updated_by = v_uid
       where id = p_id
      returning * into v_row;
    exception
      when unique_violation then
        perform internal.raise_conflict('admin.errors.mappingDuplicate');
      when check_violation then
        perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('input', 'invalid'));
    end;
    perform internal.audit_append('mapping.updated', 'position_mapping', v_row.id::text, null, null,
      'messages.audit.mappingUpdated',
      pg_catalog.jsonb_build_object('position', v_row.position_code, 'role', coalesce(v_row.role, '')),
      pg_catalog.jsonb_build_object('positionCode', v_row.position_code, 'role', v_row.role, 'scopeLevel', v_row.scope_level, 'active', v_row.active),
      null, false, p_request_id);
  end if;
  return internal.mapping_json(v_row);
end $$;

create function public.delete_position_mapping(p_id uuid, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid;
  v_replay boolean;
  v_row public.position_role_mappings%rowtype;
begin
  v_uid := internal.admin_caller();
  v_replay := internal.audit_replay(v_uid, p_request_id, 'mapping.deleted');
  if not app.can_anywhere('role.mapping.manage') then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  select * into v_row from public.position_role_mappings m where m.id = p_id for update;
  if not found then
    if v_replay then
      return pg_catalog.jsonb_build_object('id', p_id);
    end if;
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  begin
    delete from public.position_role_mappings where id = p_id;
  exception when foreign_key_violation then
    -- a role term still points at it: deactivate instead
    perform internal.raise_conflict('admin.errors.mappingInUse');
  end;
  perform internal.audit_append('mapping.deleted', 'position_mapping', v_row.id::text, null, null,
    'messages.audit.mappingDeleted',
    pg_catalog.jsonb_build_object('position', v_row.position_code),
    pg_catalog.jsonb_build_object('positionCode', v_row.position_code, 'role', v_row.role, 'scopeLevel', v_row.scope_level, 'active', v_row.active),
    null, false, p_request_id);
  return pg_catalog.jsonb_build_object('id', p_id);
end $$;

-- Re-evaluates the registry positions against the current mappings (all of them, or one position
-- code) and applies every change through internal.apply_mapped_role. It closes the stale-privilege gap
-- after a mapping is edited or deactivated and covers members who registered after the import.
-- Every changed role writes its own role.assigned / role.removed audit rows (without a request id: one
-- request would otherwise own many audit rows), so the call is naturally idempotent.
create function public.reapply_position_mappings(p_position_code text default null, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid;
  v_code text := upper(btrim(p_position_code));
  v_changed int := 0;
  r record;
  v_res jsonb;
begin
  v_uid := internal.admin_caller();
  if not (app.can_anywhere('role.mapping.manage') and app.can_anywhere('integration.manage')) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if p_position_code is not null and v_code !~ '^[A-Z][A-Z0-9_]{1,63}$' then
    perform internal.raise_validation('messages.validation.positionCodeFormat', pg_catalog.jsonb_build_object('positionCode', 'invalid'));
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('registry_apply'));
  for r in
    select m.user_id
      from public.registry_people rp
      join public.members m on upper(m.dem_id) = rp.dem_id
     where v_code is null or rp.position_code = v_code
     order by m.user_id
  loop
    v_res := internal.apply_mapped_role(r.user_id, null, v_uid);
    if (v_res ->> 'changed')::boolean then
      v_changed := v_changed + 1;
      perform internal.notify_users(array[r.user_id], 'chapter', 'messages.notifications.roleChanged',
        pg_catalog.jsonb_build_object('role', coalesce(v_res ->> 'toRole', ''), 'scope', coalesce(v_res ->> 'scopeLevel', '')), null, v_uid);
    end if;
  end loop;
  return pg_catalog.jsonb_build_object('changed', v_changed);
end $$;

-- Evaluates the mapping rules for a position code without changing anything. Counts include only the
-- members whose chapter the caller may see; no names, no contact data.
create function public.preview_position_mapping(p_position_code text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid;
  v_code text := upper(btrim(coalesce(p_position_code, '')));
  v_map public.position_role_mappings%rowtype;
  v_chapter uuid;
  v_count int;
  v_scope jsonb;
begin
  v_uid := internal.admin_caller();
  if not app.can_anywhere('role.read') then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  select * into v_map from public.position_role_mappings m
   where m.position_code = v_code and m.active
   order by m.priority desc, m.updated_at desc, m.id limit 1;
  select count(*)::int into v_count
    from public.registry_people rp
    join public.members m on upper(m.dem_id) = rp.dem_id
   where rp.position_code = v_code and rp.registry_status = 'active' and app.can_obj('role.read', m.chapter_id);
  select m.chapter_id into v_chapter
    from public.registry_people rp
    join public.members m on upper(m.dem_id) = rp.dem_id
   where rp.position_code = v_code and rp.registry_status = 'active' and app.can_obj('role.read', m.chapter_id)
   order by m.chapter_id limit 1;
  if v_map.id is null or v_map.role is null then
    v_scope := null;
  elsif v_map.scope_level in ('national', 'system') then
    v_scope := pg_catalog.jsonb_build_object('level', v_map.scope_level);
  elsif v_chapter is not null then
    v_scope := pg_catalog.jsonb_build_object('level', 'chapter', 'chapterIds', pg_catalog.jsonb_build_array(v_chapter));
  else
    v_scope := null;
  end if;
  return pg_catalog.jsonb_build_object(
    'positionCode', v_code,
    'matchedMapping', case when v_map.id is null then null else internal.mapping_json(v_map) end,
    'role', v_map.role,
    'scopeLevel', case when v_map.id is null then null else v_map.scope_level end,
    'exampleScope', v_scope,
    'affectedMemberCount', v_count);
end $$;

-- Distinct registry positions with the number of members (visible to the caller) who hold them.
create function public.list_imported_positions() returns setof jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid;
begin
  v_uid := internal.admin_caller();
  if not app.can_anywhere('role.read') then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  return query
  select pg_catalog.jsonb_build_object(
           'code', p.position_code,
           'title', internal.loc(p.title_en, p.title_bg),
           'level', p.level,
           'memberCount', p.member_count,
           'mappingId', (select m.id from public.position_role_mappings m
                          where m.position_code = p.position_code and m.active
                          order by m.priority desc, m.updated_at desc, m.id limit 1))
    from (
      select rp.position_code, min(rp.position_title_en) as title_en, min(rp.position_title_bg) as title_bg,
             coalesce(min(rp.position_level), 'chapter') as level,
             count(m.user_id) filter (where m.user_id is not null and app.can_obj('role.read', m.chapter_id))::int as member_count
        from public.registry_people rp
        left join public.members m on upper(m.dem_id) = rp.dem_id
       where rp.position_code is not null and rp.registry_status = 'active'
       group by rp.position_code) p
   order by p.position_code;
end $$;

revoke all on function internal.mapping_json(public.position_role_mappings), internal.parse_mapping_input(jsonb)
  from public, anon, authenticated;
revoke all on function public.create_position_mapping(jsonb, uuid), public.update_position_mapping(uuid, jsonb, uuid),
  public.delete_position_mapping(uuid, uuid), public.reapply_position_mappings(text, uuid),
  public.preview_position_mapping(text), public.list_imported_positions() from public, anon;
grant execute on function public.create_position_mapping(jsonb, uuid), public.update_position_mapping(uuid, jsonb, uuid),
  public.delete_position_mapping(uuid, uuid), public.reapply_position_mappings(text, uuid),
  public.preview_position_mapping(text), public.list_imported_positions() to authenticated;
