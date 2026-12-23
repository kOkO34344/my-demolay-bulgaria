-- M2i.1: the audit actions of open events and placeholders, and the commit-time guard of public.events learns them.
-- The guard list is APPENDED to (register_require_audit would replace the whole list the earlier bands built).
insert into app.audit_actions (code) values
  ('event.added'),
  ('event.details_filled'),
  ('event.placeholder_dismissed')
on conflict do nothing;

update internal.require_audit_registry
   set allowed_actions = allowed_actions || array['event.added', 'event.details_filled', 'event.placeholder_dismissed']
 where table_name = 'public.events'::regclass
   and not ('event.added' = any (allowed_actions));
