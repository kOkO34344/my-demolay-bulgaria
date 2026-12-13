-- Events audit: action codes (all already exist in the foundation list; kept here so the band is
-- self-contained) and the commit-time guards. rsvps are self-service and exempt, as in the mock.
insert into app.audit_actions (code) values
  ('event.created'),
  ('event.updated'),
  ('event.published'),
  ('event.cancelled'),
  ('event.capacity_changed'),
  ('event.visibility_changed'),
  ('event.note_added'),
  ('attendance.recorded')
on conflict do nothing;

select internal.register_require_audit('public.events'::regclass, 'event', 'id',
  array['event.created', 'event.updated', 'event.published', 'event.cancelled', 'event.capacity_changed', 'event.visibility_changed']);
select internal.register_require_audit('public.event_notes'::regclass, 'event', 'event_id', array['event.note_added']);
select internal.register_require_audit('public.attendance'::regclass, 'event', 'event_id', array['attendance.recorded']);
