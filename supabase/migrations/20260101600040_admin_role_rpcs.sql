-- Role administration RPCs: check_assign_role (picker support), assign_role and end_role.
-- Pattern: …000020 reference implementation. Denials of internal.check_assign_role map to PT403 reasons:
-- self_assignment -> self_action, escalation and target_outranks -> role_escalation, anything else ->
-- permission_denied. The target's roles are read server-side; a mapping-sourced row is never ended here.

-- Maps a check_assign_role / can_create_special_assignment reason to the PT403 reason of the error table.
create function internal.admin_denial_reason(p_reason text) returns text
language sql immutable set search_path = '' as $$
  select case p_reason
           when 'self_assignment' then 'self_action'
           when 'self_action' then 'self_action'
           when 'escalation' then 'role_escalation'
           when 'target_outranks' then 'role_escalation'
           else 'permission_denied' end
$$;

create function public.check_assign_role(p_role text, p_scope jsonb, p_target uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := internal.admin_caller();
  v_scope record;
  m public.members%rowtype;
  v_reason text;
begin
  select * into v_scope from internal.parse_scope(p_scope);
  select * into m from public.members x where x.user_id = p_target;
  if not found or not internal.admin_member_visible(m.chapter_id) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  v_reason := internal.check_assign_role(v_uid, p_role, v_scope.level, v_scope.chapter_ids, p_target);
  return pg_catalog.jsonb_build_object('allowed', v_reason is null, 'reason', v_reason);
end $$;

create function public.assign_role(p_user_id uuid, p_role text, p_scope jsonb, p_reason text, p_request_id uuid default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid;
  v_replay boolean;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_scope record;
  m public.members%rowtype;
  v_denied text;
  v_ra public.role_assignments%rowtype;
begin
  -- 0 identity and idempotency
  v_uid := internal.admin_caller();
  v_replay := internal.audit_replay(v_uid, p_request_id, 'role.assigned');
  -- 1 validate input
  if char_length(v_reason) < app.limit('MIN_REASON_LENGTH') then
    perform internal.raise_validation('validation.tooShort', pg_catalog.jsonb_build_object('reason', pg_catalog.jsonb_build_object('count', app.limit('MIN_REASON_LENGTH'))));
  end if;
  if char_length(v_reason) > 500 then
    perform internal.raise_validation('validation.tooLong', pg_catalog.jsonb_build_object('reason', pg_catalog.jsonb_build_object('count', 500)));
  end if;
  if p_role is null or not exists (select 1 from app.roles r where r.code = p_role) then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('role', 'invalid'));
  end if;
  select * into v_scope from internal.parse_scope(p_scope);
  -- 2 load and lock the target (serialises assignments); mask when the caller cannot see it
  select * into m from public.members x where x.user_id = p_user_id for update;
  if not found or not internal.admin_member_visible(m.chapter_id) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  -- 3 authorize
  if m.status <> 'active' or m.member_type = 'parent' then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'invalid_transition');
  end if;
  if p_role = 'sysadmin' and not internal.holds_at_scope(v_uid, 'role.assign', 'system', null) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  v_denied := internal.check_assign_role(v_uid, p_role, v_scope.level, v_scope.chapter_ids, p_user_id);
  if v_denied is not null then
    perform internal.raise_forbidden('dbCore.errors.forbidden', internal.admin_denial_reason(v_denied));
  end if;
  -- 5 write, 6 audit, 7 notify
  if v_replay then
    select * into v_ra from public.role_assignments ra
     where ra.user_id = p_user_id and ra.role = p_role and ra.source = 'manual' and ra.assigned_by = v_uid
     order by ra.created_at desc, ra.id limit 1;
    if not found then
      perform internal.raise_not_found('dbCore.errors.notFound');
    end if;
  else
    begin
      insert into public.role_assignments (user_id, role, scope_level, chapter_ids, source, assigned_by, reason)
      values (p_user_id, p_role, v_scope.level, v_scope.chapter_ids, 'manual', v_uid, v_reason)
      returning * into v_ra;
    exception when unique_violation then
      perform internal.raise_conflict('admin.errors.roleAlreadyHeld');
    end;
    perform internal.audit_append('role.assigned', 'role_assignment', p_user_id::text, m.chapter_id, p_user_id,
      'messages.audit.roleAssigned',
      pg_catalog.jsonb_build_object('name', internal.loc(m.display_name_en, m.display_name_bg), 'role', p_role,
                                    'scope', v_scope.level, 'reason', v_reason),
      pg_catalog.jsonb_build_object('assignmentId', v_ra.id, 'role', p_role, 'scopeLevel', v_scope.level,
                                    'chapterIds', pg_catalog.to_jsonb(v_scope.chapter_ids), 'source', 'manual'),
      null, false, p_request_id);
    perform internal.notify_users(array[p_user_id], 'chapter', 'messages.notifications.roleChanged',
      pg_catalog.jsonb_build_object('role', p_role, 'scope', v_scope.level), null, v_uid);
  end if;
  -- 8 return
  return internal.role_assignment_json(v_ra);
end $$;

create function public.end_role(p_assignment_id uuid, p_reason text, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid;
  v_replay boolean;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_ra public.role_assignments%rowtype;
  m public.members%rowtype;
  v_denied text;
  v_admin_role boolean;
begin
  v_uid := internal.admin_caller();
  v_replay := internal.audit_replay(v_uid, p_request_id, 'role.removed');
  if char_length(v_reason) < app.limit('MIN_REASON_LENGTH') then
    perform internal.raise_validation('validation.tooShort', pg_catalog.jsonb_build_object('reason', pg_catalog.jsonb_build_object('count', app.limit('MIN_REASON_LENGTH'))));
  end if;
  if char_length(v_reason) > 500 then
    perform internal.raise_validation('validation.tooLong', pg_catalog.jsonb_build_object('reason', pg_catalog.jsonb_build_object('count', 500)));
  end if;
  select * into v_ra from public.role_assignments ra where ra.id = p_assignment_id for update;
  -- an ended, unknown or invisible assignment look the same (a replay may find its own ended row)
  if not found or (v_ra.ended_at is not null and not v_replay)
     or not internal.admin_member_visible(v_ra.member_chapter_id) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  select * into m from public.members x where x.user_id = v_ra.user_id for update;
  if v_ra.source = 'mapping' then
    -- change the position or the mapping and run reapply_position_mappings instead
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'invalid_transition');
  end if;
  v_denied := internal.check_assign_role(v_uid, v_ra.role, v_ra.scope_level, v_ra.chapter_ids, v_ra.user_id, v_ra.id);
  v_admin_role := exists (select 1 from app.role_grants g
                           where g.role = v_ra.role
                             and (g.permission = 'system.manage' or (g.permission = 'role.assign' and g.scope_level = 'system')));
  -- ending the last administrator's own administrator role reports lastAdmin rather than self_action
  if v_denied = 'self_assignment' and v_admin_role and internal.would_orphan_system_admin(v_ra.user_id) then
    perform internal.raise_conflict('dbCore.errors.lastAdmin');
  end if;
  if v_denied is not null then
    perform internal.raise_forbidden('dbCore.errors.forbidden', internal.admin_denial_reason(v_denied));
  end if;
  if not v_replay then
    if v_admin_role and internal.would_orphan_system_admin(v_ra.user_id) then
      perform internal.raise_conflict('dbCore.errors.lastAdmin');
    end if;
    update public.role_assignments
       set ended_at = internal.now(), ended_by = v_uid, ended_reason = v_reason
     where id = v_ra.id
    returning * into v_ra;
    perform internal.audit_append('role.removed', 'role_assignment', v_ra.user_id::text, m.chapter_id, v_ra.user_id,
      'messages.audit.roleRemoved',
      pg_catalog.jsonb_build_object('name', internal.loc(m.display_name_en, m.display_name_bg), 'role', v_ra.role,
                                    'scope', v_ra.scope_level, 'reason', v_reason),
      pg_catalog.jsonb_build_object('assignmentId', v_ra.id, 'role', v_ra.role, 'scopeLevel', v_ra.scope_level,
                                    'chapterIds', pg_catalog.to_jsonb(v_ra.chapter_ids), 'source', v_ra.source),
      null, false, p_request_id);
    perform internal.notify_users(array[v_ra.user_id], 'chapter', 'messages.notifications.roleRemoved',
      pg_catalog.jsonb_build_object('role', v_ra.role, 'scope', v_ra.scope_level), null, v_uid);
  end if;
  return internal.role_assignment_json(v_ra);
end $$;

revoke all on function internal.admin_denial_reason(text) from public, anon, authenticated;
revoke all on function public.check_assign_role(text, jsonb, uuid), public.assign_role(uuid, text, jsonb, text, uuid),
  public.end_role(uuid, text, uuid) from public, anon;
grant execute on function public.check_assign_role(text, jsonb, uuid), public.assign_role(uuid, text, jsonb, text, uuid),
  public.end_role(uuid, text, uuid) to authenticated;
