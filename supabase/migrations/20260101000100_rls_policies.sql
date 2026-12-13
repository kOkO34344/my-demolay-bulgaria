-- Row Level Security: grants and policies of the foundation tables. Every table has RLS enabled and
-- forced; authenticated has SELECT only (column-level on personal tables), no write grants anywhere.
-- Row-independent checks use (select app.can_anywhere('x')); row-dependent checks use the set-based
-- helpers (chapters_for, holds_*), so both become InitPlans evaluated once per statement.
-- Policies never join members from the assignment tables (RLS recursion): they use the
-- denormalized member_chapter_id / child_chapter_id columns.

-- chapters: names are readable by every authenticated member (registered in tests.lint_allow as using_true).
grant select on public.chapters to authenticated;
create policy chapters_select_all on public.chapters for select to authenticated using (true);

-- chapter_details: meeting data needs chapter.read in scope (members of the chapter and national roles; never parents).
grant select on public.chapter_details to authenticated;
create policy chapter_details_select_member on public.chapter_details for select to authenticated
  using (chapter_id = any ((select app.chapters_for('chapter.read'))::uuid[]));

-- members: column-level SELECT; never dem_id, status_reason, status_changed_by, bio, last_login_at.
grant select (user_id, username, first_name_en, first_name_bg, last_name_en, last_name_bg,
              display_name_en, display_name_bg, avatar_path, chapter_id, member_type, status, joined_at, created_at)
  on public.members to authenticated;

-- A: own row (while active).
create policy members_select_own on public.members for select to authenticated
  using (user_id = (select auth.uid()) and (select app.is_active()));
-- B: staff of the chapter see every status (mirrors the mock canSeeMember).
create policy members_select_staff on public.members for select to authenticated
  using (chapter_id = any ((select app.chapters_for('member.access.manage'))::uuid[])
      or chapter_id = any ((select app.chapters_for('role.read'))::uuid[]));
-- C: roster for officers: active, directory-listed members only.
create policy members_select_roster on public.members for select to authenticated
  using (chapter_id = any ((select app.chapters_for('chapter.directory.read'))::uuid[])
         and status = 'active' and show_in_directory);

-- member_private: own row only, no staff policy (staff read it through the audited get_member RPC).
grant select (user_id, email, phone, birth_date, address) on public.member_private to authenticated;
create policy member_private_select_own on public.member_private for select to authenticated
  using (user_id = (select auth.uid()) and (select app.is_active()));

-- parent_child_links: a parent reads their own links; chapter access managers read links of their chapter's children.
grant select on public.parent_child_links to authenticated;
create policy parent_child_links_select_parent on public.parent_child_links for select to authenticated
  using ((parent_id = (select auth.uid()) and (select app.is_active()))
      or child_chapter_id = any ((select app.chapters_for('member.access.manage'))::uuid[]));

-- member_consents, member_status_events, audit_log, email_outbox: no authenticated grant at all
-- (RLS enabled and forced, no policy): reads go through definer RPCs.

-- role_assignments / special_assignments: own rows, or role.read in the member's chapter.
grant select on public.role_assignments to authenticated;
create policy role_assignments_select_own on public.role_assignments for select to authenticated
  using (user_id = (select auth.uid()) and (select app.is_active()));
create policy role_assignments_select_staff on public.role_assignments for select to authenticated
  using (member_chapter_id = any ((select app.chapters_for('role.read'))::uuid[]));

grant select on public.special_assignments to authenticated;
create policy special_assignments_select_own on public.special_assignments for select to authenticated
  using (user_id = (select auth.uid()) and (select app.is_active()));
create policy special_assignments_select_staff on public.special_assignments for select to authenticated
  using (member_chapter_id = any ((select app.chapters_for('role.read'))::uuid[]));

-- position_role_mappings: readable by role managers and role readers anywhere.
grant select on public.position_role_mappings to authenticated;
create policy position_role_mappings_select_staff on public.position_role_mappings for select to authenticated
  using ((select app.can_anywhere('role.mapping.manage')) or (select app.can_anywhere('role.read')));

-- notifications and preferences: own rows only (writes go through comms-audit RPCs).
grant select on public.notifications to authenticated;
create policy notifications_select_own on public.notifications for select to authenticated
  using (user_id = (select auth.uid()) and (select app.is_active()));
grant select on public.notification_prefs to authenticated;
create policy notification_prefs_select_own on public.notification_prefs for select to authenticated
  using (user_id = (select auth.uid()) and (select app.is_active()));
