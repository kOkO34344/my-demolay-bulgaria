-- Events RLS: SELECT policies only (no INSERT, UPDATE or DELETE policy and no write grant). Every helper
-- call is an InitPlan ((select app.x(...))); the child tables use their denormalized columns, so no
-- policy joins another table or calls a helper per row. events_transitions has no policy and no grant.

-- Drafts are visible to event.update holders in scope; every other status to event.read holders.
-- National events (chapter_id is null) use can_anywhere like canViewEvent (no target).
create policy events_select_member on public.events for select to authenticated using (
     (status <> 'draft' and (
          (select app.holds_all_chapters('event.read'))
       or chapter_id = any ((select app.chapters_for('event.read'))::uuid[])
       or (chapter_id is null and (select app.can_anywhere('event.read'))) ))
  or (status = 'draft' and (
          (select app.holds_all_chapters('event.update'))
       or chapter_id = any ((select app.chapters_for('event.update'))::uuid[])
       or (chapter_id is null and (select app.holds_national('event.update'))) )) );

-- Organizer notes: the organizer, or event.update holders in scope.
create policy event_notes_select_manager on public.event_notes for select to authenticated using (
     (event_organizer_id = (select auth.uid()) and (select app.is_active()))
  or event_chapter_id = any ((select app.chapters_for('event.update'))::uuid[])
  or (select app.holds_all_chapters('event.update'))
  or (event_chapter_id is null and (select app.holds_national('event.update'))) );

-- Replies: own row, or event.participants.read in scope. Members of a 'members' participant list use
-- the event_participants() RPC and never read this table.
create policy rsvps_select_own on public.rsvps for select to authenticated using (
  user_id = (select auth.uid()) and (select app.is_active()) );
create policy rsvps_select_organizer on public.rsvps for select to authenticated using (
     event_chapter_id = any ((select app.chapters_for('event.participants.read'))::uuid[])
  or (select app.holds_all_chapters('event.participants.read'))
  or (event_chapter_id is null and (select app.holds_national('event.participants.read'))) );

-- Attendance: own row, or attendance.read in scope.
create policy attendance_select_own on public.attendance for select to authenticated using (
  user_id = (select auth.uid()) and (select app.is_active()) );
create policy attendance_select_staff on public.attendance for select to authenticated using (
     event_chapter_id = any ((select app.chapters_for('attendance.read'))::uuid[])
  or (select app.holds_all_chapters('attendance.read'))
  or (event_chapter_id is null and (select app.holds_national('attendance.read'))) );
