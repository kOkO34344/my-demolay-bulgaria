-- Content (M3.1), the public news mirror: the only content object anon may read. A plain projection of
-- base tables (owner privileges, so it bypasses the forced RLS of the base tables), security_barrier,
-- with an explicit column list that carries NO identity data (no author, reviewer, approver, photo,
-- attachment, related, pinned, read or note data). Only posts that are published, asked for, signed off
-- by an adult, addressed to all members and complete in both languages appear. Registered in
-- tests.lint_allow(anon_object) by seeds/30_content.sql; its exact column list is asserted.
create view public.public_posts with (security_barrier = true) as
select p.id,
       p.public_slug,
       p.audience_scope,
       p.chapter_id,
       te.title   as title_en,
       tb.title   as title_bg,
       te.summary as summary_en,
       tb.summary as summary_bg,
       te.body    as body_en,
       tb.body    as body_bg,
       p.published_at,
       p.public_approved_at as signed_off_at,
       p.updated_at
  from public.posts p
  join public.post_translations te on te.post_id = p.id and te.locale = 'en'
  join public.post_translations tb on tb.post_id = p.id and tb.locale = 'bg'
 where p.status = 'published'
   and p.public_requested
   and p.public_approved_by is not null
   and p.audience_visibility = 'all_members'
   and p.public_slug is not null
   and btrim(te.title) <> '' and btrim(te.summary) <> '' and btrim(te.body) <> ''
   and btrim(tb.title) <> '' and btrim(tb.summary) <> '' and btrim(tb.body) <> '';

revoke all on public.public_posts from public, anon, authenticated, service_role;
grant select on public.public_posts to anon, authenticated;
