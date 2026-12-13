-- internal.apply_mapped_role: the only place a registry position becomes an application role.
-- A role is granted only when ALL of these hold: a member with that DeM ID exists, is not a parent,
-- is active, and sha256(dem_id | birth date | lower(normalized last name)) equals the registry's
-- identity_key (so a typed DeM ID alone never grants anything). The hash is computed here and never
-- returned. Outcomes: mapped, no_role, unmapped, no_position. Manual role rows are never touched.
-- No EXECUTE for any API role: only definer code (import apply, reapply, exception resolution) calls it.

create function internal.registry_identity_key(p_dem_id text, p_birth date, p_last_name text) returns bytea
language sql immutable set search_path = '' as $$
  select sha256(pg_catalog.convert_to(
    upper(btrim(p_dem_id)) || '|' || pg_catalog.to_char(p_birth, 'YYYY-MM-DD') || '|'
    || lower(pg_catalog.regexp_replace(btrim(p_last_name), '\s+', ' ', 'g')), 'utf8'))
$$;

-- Raises (or keeps) one open exception. Exceptions carry only codes and generic text, never contact data.
create function internal.registry_open_exception(
  p_import uuid, p_kind text, p_ref text, p_dem_id text, p_position text, p_chapter_code text, p_en text, p_bg text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.registry_exceptions (import_id, kind, external_ref, dem_id, position_code, chapter_code, details)
  values (p_import, p_kind, p_ref, p_dem_id, p_position, p_chapter_code, internal.loc(p_en, p_bg))
  on conflict (kind, external_ref) where status = 'open' do nothing;
end $$;

create function internal.apply_mapped_role(p_user uuid, p_import uuid, p_actor uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_now timestamptz := internal.now();
  m public.members%rowtype;
  mp public.member_private%rowtype;
  rp public.registry_people%rowtype;
  v_map public.position_role_mappings%rowtype;
  v_any_mapping boolean;
  v_role text;
  v_level text;
  v_ids uuid[];
  v_chapter uuid;
  v_open public.role_assignments%rowtype;
  v_has_open boolean;
  v_new public.role_assignments%rowtype;
  v_name jsonb;
  v_from text;
begin
  select * into m from public.members x where x.user_id = p_user for update;
  if not found or m.dem_id is null then
    return pg_catalog.jsonb_build_object('outcome', 'no_position', 'changed', false);
  end if;
  select * into rp from public.registry_people r where r.dem_id = upper(btrim(m.dem_id));
  if not found then
    return pg_catalog.jsonb_build_object('outcome', 'no_position', 'changed', false);
  end if;
  -- locked and parent accounts never receive a role
  if m.status <> 'active' or m.member_type = 'parent' then
    return pg_catalog.jsonb_build_object('outcome', 'no_role', 'changed', false, 'reason', 'not_eligible');
  end if;
  -- identity match: DeM ID, birth date and last name (English or Bulgarian spelling)
  select * into mp from public.member_private x where x.user_id = p_user;
  if mp.birth_date is null
     or rp.identity_key not in (internal.registry_identity_key(m.dem_id, mp.birth_date, m.last_name_en),
                                internal.registry_identity_key(m.dem_id, mp.birth_date, m.last_name_bg)) then
    perform internal.registry_open_exception(p_import, 'identity_mismatch', rp.external_ref, rp.dem_id, rp.position_code, rp.chapter_code,
      'The registry entry does not match the member record (identity check failed); no role was granted.',
      'Записът в регистъра не съвпада с членския запис (проверката на самоличността е неуспешна); не е дадена роля.');
    return pg_catalog.jsonb_build_object('outcome', 'no_role', 'changed', false, 'reason', 'identity_mismatch');
  end if;
  if rp.registry_status = 'left' or rp.position_code is null then
    return pg_catalog.jsonb_build_object('outcome', 'no_position', 'changed', false);
  end if;

  select * into v_map from public.position_role_mappings pm
   where pm.position_code = rp.position_code and pm.active
   order by pm.priority desc, pm.updated_at desc, pm.id limit 1;
  if not found then
    select exists (select 1 from public.position_role_mappings pm where pm.position_code = rp.position_code) into v_any_mapping;
    if not v_any_mapping then
      perform internal.registry_open_exception(p_import, 'unmapped_position', rp.external_ref, rp.dem_id, rp.position_code, rp.chapter_code,
        'The position code ' || rp.position_code || ' has no role mapping.',
        'Кодът на длъжността ' || rp.position_code || ' няма съпоставена роля.');
      return pg_catalog.jsonb_build_object('outcome', 'unmapped', 'changed', false);
    end if;
    -- every mapping of the code is deactivated: the position carries no role any more
    v_role := null;
  else
    v_role := v_map.role;
  end if;

  select * into v_open from public.role_assignments ra where ra.user_id = p_user and ra.source = 'mapping' and ra.ended_at is null;
  v_has_open := found;
  v_name := internal.loc(m.display_name_en, m.display_name_bg);

  if v_role is not null then
    if v_map.scope_level in ('national', 'system') then
      v_level := v_map.scope_level;
      v_ids := null;
    else
      v_chapter := coalesce(rp.position_chapter_id, rp.chapter_id);
      if v_chapter is null or v_chapter <> m.chapter_id then
        perform internal.registry_open_exception(p_import, 'conflict', rp.external_ref, rp.dem_id, rp.position_code, rp.chapter_code,
          'The chapter of the position differs from the chapter of the member; no role was granted.',
          'Обителта на длъжността се различава от обителта на члена; не е дадена роля.');
        return pg_catalog.jsonb_build_object('outcome', 'no_role', 'changed', false, 'reason', 'conflict');
      end if;
      v_level := v_map.scope_level;
      v_ids := array[v_chapter];
    end if;
    if v_has_open and v_open.role = v_role and v_open.scope_level = v_level
       and v_open.chapter_ids is not distinct from v_ids then
      return pg_catalog.jsonb_build_object('outcome', 'mapped', 'changed', false, 'toRole', v_role, 'scopeLevel', v_level);
    end if;
  elsif not v_has_open then
    return pg_catalog.jsonb_build_object('outcome', 'no_role', 'changed', false);
  end if;

  -- end the previous mapping row (manual rows are never touched), then insert the new one
  if v_has_open then
    v_from := v_open.role;
    update public.role_assignments set ended_at = v_now, ended_by = p_actor, ended_reason = 'mapping_changed' where id = v_open.id;
    perform internal.audit_append('role.removed', 'role_assignment', p_user::text, m.chapter_id, p_user,
      'messages.audit.roleRemoved',
      pg_catalog.jsonb_build_object('name', v_name, 'role', v_open.role, 'scope', v_open.scope_level, 'reason', 'mapping_changed'),
      pg_catalog.jsonb_build_object('assignmentId', v_open.id, 'role', v_open.role, 'scopeLevel', v_open.scope_level, 'source', 'mapping'),
      p_actor);
  end if;
  if v_role is not null then
    insert into public.role_assignments (user_id, role, scope_level, chapter_ids, source, mapping_id, assigned_by, import_id)
    values (p_user, v_role, v_level, v_ids, 'mapping', v_map.id, null, p_import)
    returning * into v_new;
    perform internal.audit_append('role.assigned', 'role_assignment', p_user::text, m.chapter_id, p_user,
      'messages.audit.roleSynced',
      pg_catalog.jsonb_build_object('name', v_name, 'role', v_role, 'scope', v_level),
      pg_catalog.jsonb_build_object('assignmentId', v_new.id, 'role', v_role, 'scopeLevel', v_level,
                                    'chapterIds', pg_catalog.to_jsonb(v_ids), 'mappingId', v_map.id, 'source', 'mapping'),
      p_actor);
  end if;
  return pg_catalog.jsonb_build_object(
    'outcome', case when v_role is null then 'no_role' else 'mapped' end, 'changed', true,
    'fromRole', v_from, 'toRole', v_role, 'scopeLevel', v_level, 'chapterIds', pg_catalog.to_jsonb(v_ids),
    'mappingId', v_map.id);
end $$;

-- The registry's own record for a DeM ID (the invitee's typed DeM ID is never trusted on its own).
-- No M3 item calls it; the signup matching of M4 does.
create function internal.registry_person(p_dem_id text)
returns table (dem_id text, chapter_id uuid, member_type text, registry_status text)
language sql stable security definer set search_path = '' as $$
  select rp.dem_id, rp.chapter_id, rp.member_type, rp.registry_status
    from public.registry_people rp where rp.dem_id = upper(btrim(p_dem_id))
$$;

revoke all on function internal.registry_identity_key(text, date, text),
  internal.registry_open_exception(uuid, text, text, text, text, text, text, text),
  internal.apply_mapped_role(uuid, uuid, uuid), internal.registry_person(text) from public, anon, authenticated;
