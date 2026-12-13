-- Content (M3.1), Row Level Security. authenticated has SELECT only, never a write grant; anon has
-- nothing. INSERT, UPDATE and DELETE policies do not exist for anyone: the content RPCs (definer) write.
-- post_transitions has no grant and no policy (definer code only).

grant select on public.posts, public.post_translations, public.post_photos, public.post_attachments,
  public.post_related, public.post_reads to authenticated;

-- One per-row helper (app.can_view_post_row, registered in tests.lint_allow as per_row_policy_helper):
-- the status branch needs the row's own status, audience and author. posts is a small editorial table.
create policy posts_select_member on public.posts for select to authenticated
  using ((select app.can_view_post_row(status, audience_scope, chapter_ids, audience_visibility, author_id)));

-- Child tables follow the parent: the subselect runs under the caller's RLS on posts.
create policy post_translations_select_member on public.post_translations for select to authenticated
  using (exists (select 1 from public.posts p where p.id = post_id));
create policy post_photos_select_member on public.post_photos for select to authenticated
  using (exists (select 1 from public.posts p where p.id = post_id));
create policy post_attachments_select_member on public.post_attachments for select to authenticated
  using (exists (select 1 from public.posts p where p.id = post_id));
create policy post_related_select_member on public.post_related for select to authenticated
  using (exists (select 1 from public.posts p where p.id = post_id));

-- Reads are private: neither authors nor managers see who read a post.
create policy post_reads_select_own on public.post_reads for select to authenticated
  using (user_id = (select auth.uid()) and (select app.is_active()));
