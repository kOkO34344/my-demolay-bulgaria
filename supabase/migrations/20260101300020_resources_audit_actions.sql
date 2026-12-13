-- Audit codes of the resources item and the commit-time guard on public.resources: no insert or update
-- without an audit row of the same transaction, entity type `resource`, an action of the list below and
-- entity_id = resources.id. resource_download_counts is deliberately NOT registered (a counter).
-- Downloads are not administrative actions and write no audit row (the ritual log is their trace).

insert into app.audit_actions (code) values
  ('resource.created'),
  ('resource.updated'),
  ('resource.archived'),
  ('resource.restored')
on conflict do nothing;

select internal.register_require_audit('public.resources'::regclass, 'resource', 'id',
  array['resource.created', 'resource.updated', 'resource.archived', 'resource.restored']);
