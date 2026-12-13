-- Content (M3.1), audit: the action codes (already part of the foundation list; inserted again with
-- on conflict do nothing so the item stands on its own) and the commit-time guard on every table the
-- RPCs write. A write to a registered table without an audit row of the same transaction, entity type
-- 'announcement', an allowed action and entity_id = the post id fails with audit_missing.
-- post_reads is NOT registered: marking a post read is not an administrative action.
insert into app.audit_actions (code) values
  ('post.created'), ('post.updated'), ('post.submitted'), ('post.withdrawn'), ('post.published'),
  ('post.returned'), ('post.archived'), ('post.restored'), ('post.public_approved'),
  ('translation.updated'), ('translation.reviewed')
on conflict do nothing;

select internal.register_require_audit('public.posts', 'announcement', 'id',
  array['post.created', 'post.updated', 'post.submitted', 'post.withdrawn', 'post.published', 'post.returned',
        'post.archived', 'post.restored', 'post.public_approved', 'translation.updated', 'translation.reviewed']);
select internal.register_require_audit('public.post_translations', 'announcement', 'post_id',
  array['post.created', 'post.updated', 'post.submitted', 'post.withdrawn', 'post.published', 'post.returned',
        'post.archived', 'post.restored', 'post.public_approved', 'translation.updated', 'translation.reviewed']);
select internal.register_require_audit('public.post_photos', 'announcement', 'post_id',
  array['post.created', 'post.updated', 'post.submitted', 'post.withdrawn', 'post.published', 'post.returned',
        'post.archived', 'post.restored', 'post.public_approved', 'translation.updated', 'translation.reviewed']);
select internal.register_require_audit('public.post_attachments', 'announcement', 'post_id',
  array['post.created', 'post.updated', 'post.submitted', 'post.withdrawn', 'post.published', 'post.returned',
        'post.archived', 'post.restored', 'post.public_approved', 'translation.updated', 'translation.reviewed']);
select internal.register_require_audit('public.post_related', 'announcement', 'post_id',
  array['post.created', 'post.updated', 'post.submitted', 'post.withdrawn', 'post.published', 'post.returned',
        'post.archived', 'post.restored', 'post.public_approved', 'translation.updated', 'translation.reviewed']);
