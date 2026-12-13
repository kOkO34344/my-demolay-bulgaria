-- Audit action codes written by comms-audit. notification.broadcast is already a foundation code;
-- the insert is idempotent. audit.exported is new (AUDIT_ACTIONS gains it before M4).
insert into app.audit_actions (code) values
  ('notification.broadcast'),
  ('audit.exported')
on conflict do nothing;
