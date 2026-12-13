-- Special (time-boxed) assignments: create and revoke. Only the allowlisted permissions of
-- app.special_assignable_permissions can be granted (exact codes); the approver is an active member
-- who is neither the target nor the actor. Revoking takes effect at once because effective_grants_for
-- reads revoked_at. The approver is validated and recorded in the audit metadata (the table has no
-- approver column; assigned_by is the actor).

create function public.create_special_assignment(
  p_user_id uuid, p_permission text, p_scope jsonb, p_starts_at timestamptz, p_ends_at timestamptz,
  p_reason text, p_approver_id uuid, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid;
  v_replay boolean;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_scope record;
  v_levels text[];
  m public.members%rowtype;
  a public.members%rowtype;
  v_denied text;
  v_sa public.special_assignments%rowtype;
begin
  -- 0 identity and idempotency
  v_uid := internal.admin_caller();
  v_replay := internal.audit_replay(v_uid, p_request_id, 'special_assignment.created');
  -- 1 validate input
  if char_length(v_reason) < app.limit('MIN_REASON_LENGTH') then
    perform internal.raise_validation('validation.tooShort', pg_catalog.jsonb_build_object('reason', pg_catalog.jsonb_build_object('count', app.limit('MIN_REASON_LENGTH'))));
  end if;
  if char_length(v_reason) > 500 then
    perform internal.raise_validation('validation.tooLong', pg_catalog.jsonb_build_object('reason', pg_catalog.jsonb_build_object('count', 500)));
  end if;
  perform internal.assert_permission(p_permission);
  -- exact codes, no wildcards: anything outside the allowlist is refused whatever the scope
  if not exists (select 1 from app.special_assignable_permissions s where s.permission = p_permission) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  select * into v_scope from internal.parse_scope(p_scope);
  if v_scope.level = 'multi_chapter' and cardinality(v_scope.chapter_ids) < 2 then
    perform internal.raise_validation('dbCore.errors.invalidScope', pg_catalog.jsonb_build_object('scope', 'invalid'));
  end if;
  select p.scope_levels into v_levels from app.permissions p where p.code = p_permission;
  if not (v_scope.level = any (v_levels)) then
    perform internal.raise_validation('dbCore.errors.invalidScope', pg_catalog.jsonb_build_object('scope', 'invalid'));
  end if;
  if p_starts_at is null or p_ends_at is null or p_ends_at <= p_starts_at or p_ends_at <= internal.now()
     or p_ends_at > p_starts_at + make_interval(days => app.limit('SPECIAL_MAX_DAYS')) then
    perform internal.raise_validation('dbCore.errors.invalidDuration', pg_catalog.jsonb_build_object('endsAt', 'invalid'));
  end if;
  -- 2 load and lock the target; mask when the caller cannot see it or it is not an active member
  select * into m from public.members x where x.user_id = p_user_id for update;
  if not found or not internal.admin_member_visible(m.chapter_id) or m.status <> 'active' then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  -- 3 authorize
  if m.member_type = 'parent' then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'invalid_transition');
  end if;
  v_denied := internal.can_create_special_assignment(v_uid, p_permission, v_scope.level, v_scope.chapter_ids, p_user_id);
  if v_denied is not null then
    perform internal.raise_forbidden('dbCore.errors.forbidden', internal.admin_denial_reason(v_denied));
  end if;
  select * into a from public.members x where x.user_id = p_approver_id;
  if not found or a.status <> 'active' or a.user_id in (p_user_id, v_uid) then
    perform internal.raise_validation('admin.errors.invalidApprover', pg_catalog.jsonb_build_object('approverId', 'invalid'));
  end if;
  -- 5 write, 6 audit, 7 notify
  if v_replay then
    select * into v_sa from public.special_assignments sa
     where sa.user_id = p_user_id and sa.permission = p_permission and sa.assigned_by = v_uid
     order by sa.created_at desc, sa.id limit 1;
    if not found then
      perform internal.raise_not_found('dbCore.errors.notFound');
    end if;
  else
    insert into public.special_assignments (user_id, permission, scope_level, chapter_ids, starts_at, ends_at, assigned_by, reason)
    values (p_user_id, p_permission, v_scope.level, v_scope.chapter_ids, p_starts_at, p_ends_at, v_uid, v_reason)
    returning * into v_sa;
    perform internal.audit_append('special_assignment.created', 'special_assignment', p_user_id::text, m.chapter_id, p_user_id,
      'messages.audit.specialAssignmentCreated',
      pg_catalog.jsonb_build_object('name', internal.loc(m.display_name_en, m.display_name_bg), 'permission', p_permission,
                                    'end', internal.iso(p_ends_at)),
      pg_catalog.jsonb_build_object('assignmentId', v_sa.id, 'permission', p_permission, 'scopeLevel', v_scope.level,
                                    'chapterIds', pg_catalog.to_jsonb(v_scope.chapter_ids), 'approverId', p_approver_id),
      null, false, p_request_id);
    perform internal.notify_users(array[p_user_id], 'chapter', 'messages.notifications.specialAssignmentGranted',
      pg_catalog.jsonb_build_object('permission', p_permission, 'start', internal.iso(p_starts_at), 'end', internal.iso(p_ends_at)),
      null, v_uid);
  end if;
  -- the approver column is not stored: the DTO reports the validated approver
  return internal.special_assignment_json(v_sa) || pg_catalog.jsonb_build_object('approverId', p_approver_id);
end $$;

create function public.revoke_special_assignment(p_id uuid, p_reason text, p_request_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid;
  v_replay boolean;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_sa public.special_assignments%rowtype;
  m public.members%rowtype;
begin
  v_uid := internal.admin_caller();
  v_replay := internal.audit_replay(v_uid, p_request_id, 'special_assignment.revoked');
  if char_length(v_reason) < app.limit('MIN_REASON_LENGTH') then
    perform internal.raise_validation('validation.tooShort', pg_catalog.jsonb_build_object('reason', pg_catalog.jsonb_build_object('count', app.limit('MIN_REASON_LENGTH'))));
  end if;
  if char_length(v_reason) > 500 then
    perform internal.raise_validation('validation.tooLong', pg_catalog.jsonb_build_object('reason', pg_catalog.jsonb_build_object('count', 500)));
  end if;
  select * into v_sa from public.special_assignments sa where sa.id = p_id for update;
  if not found or not internal.admin_member_visible(v_sa.member_chapter_id) then
    perform internal.raise_not_found('dbCore.errors.notFound');
  end if;
  if v_sa.revoked_at is not null and not v_replay then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'invalid_transition');
  end if;
  if not internal.can_revoke_special_assignment(v_uid, v_sa.scope_level, v_sa.chapter_ids) then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'permission_denied');
  end if;
  if not v_replay then
    select * into m from public.members x where x.user_id = v_sa.user_id;
    update public.special_assignments
       set revoked_at = internal.now(), revoked_by = v_uid, revoked_reason = v_reason
     where id = v_sa.id
    returning * into v_sa;
    perform internal.audit_append('special_assignment.revoked', 'special_assignment', v_sa.user_id::text, m.chapter_id, v_sa.user_id,
      'messages.audit.specialAssignmentRevoked',
      pg_catalog.jsonb_build_object('name', internal.loc(m.display_name_en, m.display_name_bg), 'permission', v_sa.permission,
                                    'reason', v_reason),
      pg_catalog.jsonb_build_object('assignmentId', v_sa.id, 'permission', v_sa.permission, 'scopeLevel', v_sa.scope_level,
                                    'chapterIds', pg_catalog.to_jsonb(v_sa.chapter_ids)),
      null, false, p_request_id);
    perform internal.notify_users(array[v_sa.user_id], 'chapter', 'messages.notifications.specialAssignmentRevoked',
      pg_catalog.jsonb_build_object('permission', v_sa.permission, 'reason', v_reason), null, v_uid);
  end if;
  return internal.special_assignment_json(v_sa);
end $$;

revoke all on function public.create_special_assignment(uuid, text, jsonb, timestamptz, timestamptz, text, uuid, uuid),
  public.revoke_special_assignment(uuid, text, uuid) from public, anon;
grant execute on function public.create_special_assignment(uuid, text, jsonb, timestamptz, timestamptz, text, uuid, uuid),
  public.revoke_special_assignment(uuid, text, uuid) to authenticated;
