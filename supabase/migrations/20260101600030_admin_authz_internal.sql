-- Admin authorization helpers: ports of holdsAtScope, checkAssignRole, canCreateSpecialAssignment and
-- canRevokeSpecialAssignment from apps/member/src/auth/policy.ts. All live in `internal`: they take an
-- explicit actor uid and read the target's roles server-side, so nobody but definer code can call them.

-- Port of policy.holdsAtScope: does the subject hold `perm` at a grant scope that contains the requested one?
create function internal.holds_at_scope(
  p_uid uuid, p_perm text, p_level text, p_chapter_ids uuid[], p_at timestamptz default internal.now()) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_chapter_level boolean := p_level in ('chapter', 'multi_chapter');
  v_ids uuid[] := case when p_level in ('chapter', 'multi_chapter')
                       then coalesce((select array_agg(distinct x) from unnest(p_chapter_ids) x), '{}'::uuid[])
                       else '{}'::uuid[] end;
begin
  perform internal.assert_permission(p_perm);
  if p_uid is null then
    return false;
  end if;
  return exists (
    select 1 from internal.effective_grants_for(p_uid, p_at) g
     where g.permission = p_perm
       and not (g.national_only and v_chapter_level)
       and case g.scope_level
             when 'system' then true
             when 'national' then p_level <> 'system'
             when 'self' then p_level = 'self'
             else p_level = 'self'
               or (v_chapter_level and cardinality(v_ids) > 0 and v_ids <@ coalesce(g.chapter_ids, '{}'::uuid[]))
           end);
end $$;

-- Port of policy.checkAssignRole. Returns null when allowed, otherwise the reason, in the order of the
-- TypeScript: missing_permission, self_assignment, scope_not_allowed_for_role, scope_not_covered,
-- escalation, target_outranks, escalation (per grant). The target's open roles are read here (the
-- caller cannot pass them); p_exclude leaves one assignment out (end_role judges against the others).
create function internal.check_assign_role(
  p_actor uuid, p_role text, p_level text, p_chapter_ids uuid[], p_target uuid, p_exclude uuid default null) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  v_now timestamptz := internal.now();
  v_role app.roles%rowtype;
  v_chapter_level boolean := p_level in ('chapter', 'multi_chapter');
  v_ids uuid[];
  v_system boolean;
  v_subject_rank int;
  v_target_rank int;
  v_home uuid;
  g record;
  v_resolved record;
begin
  if p_actor is null or not internal.can_for(p_actor, 'role.assign', '{}'::jsonb, v_now) then
    return 'missing_permission';
  end if;
  if p_target is not null and p_target = p_actor then
    return 'self_assignment';
  end if;
  select * into v_role from app.roles r where r.code = p_role;
  if not found then
    perform internal.raise_validation('dbCore.errors.invalidInput', pg_catalog.jsonb_build_object('role', 'invalid'));
  end if;
  v_ids := case when v_chapter_level then coalesce((select array_agg(distinct x order by x) from unnest(p_chapter_ids) x), '{}'::uuid[]) else null end;
  if p_level is null or not (p_level = any (v_role.allowed_scope_levels)) then
    return 'scope_not_allowed_for_role';
  end if;
  if v_chapter_level and cardinality(v_ids) = 0 then
    return 'scope_not_allowed_for_role';
  end if;
  if p_level = 'chapter' and cardinality(v_ids) <> 1 then
    return 'scope_not_allowed_for_role';
  end if;
  if not internal.holds_at_scope(p_actor, 'role.assign', p_level, v_ids, v_now) then
    return 'scope_not_covered';
  end if;

  v_system := internal.holds_at_scope(p_actor, 'role.assign', 'system', null, v_now);
  if not v_system then
    select coalesce(max(r.rank), 0) into v_subject_rank
      from public.role_assignments ra join app.roles r on r.code = ra.role
     where ra.user_id = p_actor and ra.ended_at is null;
    if v_role.rank >= v_subject_rank then
      return 'escalation';
    end if;
    select coalesce(max(r.rank), 0) into v_target_rank
      from public.role_assignments ra join app.roles r on r.code = ra.role
     where ra.user_id = p_target and ra.ended_at is null and ra.id is distinct from p_exclude;
    if v_target_rank >= v_subject_rank then
      return 'target_outranks';
    end if;
  end if;

  v_home := coalesce(v_ids[1], (select m.chapter_id from public.members m where m.user_id = p_actor));
  for g in select rg.permission, rg.scope_level from app.role_grants rg where rg.role = p_role order by rg.permission loop
    select * into v_resolved from internal.resolve_scope(g.scope_level, p_level, v_ids, v_home);
    if v_resolved.level = 'self' then
      if not internal.can_for(p_actor, g.permission, '{}'::jsonb, v_now) then
        return 'escalation';
      end if;
    elsif not internal.holds_at_scope(p_actor, g.permission, v_resolved.level, v_resolved.chapter_ids, v_now) then
      return 'escalation';
    end if;
  end loop;
  return null;
end $$;

-- Port of policy.canCreateSpecialAssignment. Returns null when allowed, otherwise the reason.
create function internal.can_create_special_assignment(
  p_actor uuid, p_permission text, p_level text, p_chapter_ids uuid[], p_target uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  v_now timestamptz := internal.now();
  v_levels text[];
  v_ids uuid[];
  v_home uuid;
begin
  perform internal.assert_permission(p_permission);
  if p_actor is null or p_target is null or p_target = p_actor then
    return 'self_action';
  end if;
  if not exists (select 1 from app.special_assignable_permissions s where s.permission = p_permission) then
    return 'permission_not_assignable';
  end if;
  select p.scope_levels into v_levels from app.permissions p where p.code = p_permission;
  if p_level is null or not (p_level = any (v_levels)) then
    return 'scope_level_not_allowed';
  end if;
  v_ids := case when p_level in ('chapter', 'multi_chapter')
                then coalesce((select array_agg(distinct x order by x) from unnest(p_chapter_ids) x), '{}'::uuid[]) else null end;
  if p_level = 'self' then
    select m.chapter_id into v_home from public.members m where m.user_id = p_actor;
    if not internal.holds_at_scope(p_actor, 'role.assign', 'chapter', array[v_home], v_now) then
      return 'role_assign_not_held';
    end if;
    if not internal.can_for(p_actor, p_permission, '{}'::jsonb, v_now) then
      return 'permission_not_held';
    end if;
    return null;
  end if;
  if not internal.holds_at_scope(p_actor, 'role.assign', p_level, v_ids, v_now) then
    return 'role_assign_not_held';
  end if;
  if not internal.holds_at_scope(p_actor, p_permission, p_level, v_ids, v_now) then
    return 'permission_not_held';
  end if;
  return null;
end $$;

-- Port of policy.canRevokeSpecialAssignment (the revoked check is the caller's state machine).
create function internal.can_revoke_special_assignment(p_actor uuid, p_level text, p_chapter_ids uuid[]) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_actor is null then
    return false;
  end if;
  if p_level = 'self' then
    return internal.can_for(p_actor, 'role.assign', '{}'::jsonb, internal.now());
  end if;
  return internal.holds_at_scope(p_actor, 'role.assign', p_level, p_chapter_ids, internal.now());
end $$;

-- ---------------------------------------------------------------------------------------------
-- Shared RPC helpers of the admin item
-- ---------------------------------------------------------------------------------------------
-- Step 0 of the RPC pattern: the caller is signed in and active. Returns the caller's uid.
create function internal.admin_caller() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    perform internal.raise_unauthorized();
  end if;
  if not app.is_active() then
    perform internal.raise_forbidden('dbCore.errors.forbidden', 'account_inactive');
  end if;
  return v_uid;
end $$;

-- May the caller (auth.uid()) see a member of this chapter in the role administration? role.read or
-- member.access.manage for the chapter, the same rows the assignment policies expose.
create function internal.admin_member_visible(p_chapter uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.can_obj('role.read', p_chapter) or app.can_obj('member.access.manage', p_chapter)
$$;

-- Parses a scope jsonb {level, chapterIds?}: chapter needs exactly one id, multi_chapter at least one,
-- every other level none. Raises PT422 dbCore.errors.invalidScope.
create function internal.parse_scope(p_scope jsonb, out level text, out chapter_ids uuid[])
language plpgsql immutable set search_path = '' as $$
declare
  v_raw jsonb;
  v_n int;
begin
  if p_scope is null or pg_catalog.jsonb_typeof(p_scope) <> 'object'
     or coalesce(p_scope ->> 'level', '') not in ('self', 'chapter', 'multi_chapter', 'national', 'system') then
    perform internal.raise_validation('dbCore.errors.invalidScope', pg_catalog.jsonb_build_object('scope', 'invalid'));
  end if;
  level := p_scope ->> 'level';
  v_raw := p_scope -> 'chapterIds';
  if v_raw is not null and pg_catalog.jsonb_typeof(v_raw) not in ('array', 'null') then
    perform internal.raise_validation('dbCore.errors.invalidScope', pg_catalog.jsonb_build_object('scope', 'invalid'));
  end if;
  if pg_catalog.jsonb_typeof(v_raw) = 'array' then
    if exists (select 1 from pg_catalog.jsonb_array_elements_text(v_raw) x where internal.try_uuid(x) is null) then
      perform internal.raise_validation('dbCore.errors.invalidScope', pg_catalog.jsonb_build_object('scope', 'invalid'));
    end if;
    chapter_ids := (select array_agg(distinct internal.try_uuid(x) order by internal.try_uuid(x))
                      from pg_catalog.jsonb_array_elements_text(v_raw) x);
  end if;
  v_n := coalesce(cardinality(chapter_ids), 0);
  if level in ('chapter', 'multi_chapter') then
    if (level = 'chapter' and v_n <> 1) or (level = 'multi_chapter' and v_n < 1) then
      perform internal.raise_validation('dbCore.errors.invalidScope', pg_catalog.jsonb_build_object('scope', 'invalid'));
    end if;
  else
    if v_n > 0 then
      perform internal.raise_validation('dbCore.errors.invalidScope', pg_catalog.jsonb_build_object('scope', 'invalid'));
    end if;
    chapter_ids := null;
  end if;
end $$;

revoke all on function internal.holds_at_scope(uuid, text, text, uuid[], timestamptz),
  internal.check_assign_role(uuid, text, text, uuid[], uuid, uuid),
  internal.can_create_special_assignment(uuid, text, text, uuid[], uuid),
  internal.can_revoke_special_assignment(uuid, text, uuid[]),
  internal.admin_caller(), internal.admin_member_visible(uuid), internal.parse_scope(jsonb)
  from public, anon, authenticated;
