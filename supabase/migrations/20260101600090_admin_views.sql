-- Plain column projections over the three assignment tables (security_invoker, so the foundation
-- policies decide the rows). Explicit column lists, no select *, no reference to schema internal and
-- no joins to members: names come from directory / get_member in the adapter.

create view public.role_assignments_v with (security_invoker = true) as
select ra.id, ra.user_id, ra.role, ra.scope_level, ra.chapter_ids, ra.member_chapter_id, ra.source, ra.mapping_id,
       ra.assigned_by, ra.reason, ra.started_at, ra.ended_at, ra.ended_by, ra.ended_reason, ra.created_at
  from public.role_assignments ra;

create view public.special_assignments_v with (security_invoker = true) as
select sa.id, sa.user_id, sa.permission, sa.scope_level, sa.chapter_ids, sa.member_chapter_id, sa.starts_at, sa.ends_at,
       sa.assigned_by, sa.reason, sa.revoked_at, sa.revoked_by, sa.revoked_reason, sa.created_at
  from public.special_assignments sa;

create view public.position_role_mappings_v with (security_invoker = true) as
select pm.id, pm.position_code, pm.position_title_en, pm.position_title_bg, pm.role, pm.scope_level, pm.priority, pm.active,
       pm.notes, pm.updated_at, pm.updated_by, pm.created_at
  from public.position_role_mappings pm;

revoke all on public.role_assignments_v, public.special_assignments_v, public.position_role_mappings_v
  from public, anon, authenticated, service_role;
grant select on public.role_assignments_v, public.special_assignments_v, public.position_role_mappings_v to authenticated;
