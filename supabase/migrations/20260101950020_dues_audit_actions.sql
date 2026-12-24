-- Dues audit (M2f.1): the action codes (the TypeScript list alone does not register them) and the commit-time
-- guards. A table is guarded when exactly one audited RPC writes it with a key the audit row can carry:
--  * dues_settings, dues_rates, dues_plans, dues_adjustments and dues_payments: the row id (a payment also by the
--    provider event that applied it);
--  * dues_charges: last_run_id, the run that created or voided the row (the run id is the audit entity id of the
--    one dues.run_completed row per run);
--  * dues_legacy_entries: the import batch.
-- Not guarded per row: receipts and their counters (issued in the same transaction as the payment, which is guarded),
-- reminders (written by the run), provider sessions and events (written by the checkout and the webhook functions,
-- whose own audit rows name the session or the payment) and the unmatched old-debt rows (one dues.legacy_imported
-- row per batch).
insert into app.audit_actions (code) values
  ('dues.plan_set'),
  ('dues.rate_set'),
  ('dues.settings_set'),
  ('dues.run_completed'),
  ('dues.payment_recorded'),
  ('dues.payment_voided'),
  ('dues.charge_adjusted'),
  ('dues.legacy_imported'),
  ('dues.receipt_issued'),
  ('dues.checkout_started'),
  ('dues.provider_event_applied'),
  ('dues.provider_event_rejected'),
  ('dues.exported')
on conflict do nothing;

select internal.register_require_audit('public.dues_settings'::regclass, 'dues_setting', 'id', array['dues.settings_set']);
select internal.register_require_audit('public.dues_rates'::regclass, 'dues_setting', 'id', array['dues.rate_set']);
select internal.register_require_audit('public.dues_plans'::regclass, 'dues_plan', 'id', array['dues.plan_set']);
select internal.register_require_audit('public.dues_runs'::regclass, 'dues_charge', 'id', array['dues.run_completed']);
select internal.register_require_audit('public.dues_charges'::regclass, 'dues_charge', 'last_run_id', array['dues.run_completed']);
select internal.register_require_audit('public.dues_payments'::regclass, 'payment', 'id',
  array['dues.payment_recorded', 'dues.payment_voided', 'dues.provider_event_applied']);
select internal.register_require_audit('public.dues_adjustments'::regclass, 'dues_charge', 'id', array['dues.charge_adjusted']);
select internal.register_require_audit('public.dues_legacy_entries'::regclass, 'dues_charge', 'import_batch', array['dues.legacy_imported']);
