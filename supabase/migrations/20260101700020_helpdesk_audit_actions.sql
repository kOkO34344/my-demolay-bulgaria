-- Audit codes of the helpdesk and the commit-time guard on both tables: no insert or update without an
-- audit row of the same transaction, entity type `ticket`, an action of the list below and entity_id =
-- the ticket id. The audit metadata holds ids, the category and counts only, never ticket text.

insert into app.audit_actions (code) values
  ('helpdesk.ticket_created'),
  ('helpdesk.ticket_replied'),
  ('helpdesk.ticket_closed'),
  ('helpdesk.ticket_reopened'),
  ('helpdesk.ticket_viewed')
on conflict do nothing;

select internal.register_require_audit('public.helpdesk_tickets'::regclass, 'ticket', 'id',
  array['helpdesk.ticket_created', 'helpdesk.ticket_replied', 'helpdesk.ticket_closed', 'helpdesk.ticket_reopened', 'helpdesk.ticket_viewed']);
select internal.register_require_audit('public.helpdesk_messages'::regclass, 'ticket', 'ticket_id',
  array['helpdesk.ticket_created', 'helpdesk.ticket_replied', 'helpdesk.ticket_closed', 'helpdesk.ticket_reopened', 'helpdesk.ticket_viewed']);
