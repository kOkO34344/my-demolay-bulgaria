-- Audit action codes of this band and the guarded tables of this band. Codes the foundation already
-- holds are skipped (on conflict do nothing). members, member_private, member_consents and
-- parent_child_links are registered by the foundation with the actions accounts relies on.

insert into app.audit_actions (code) values
  ('account.signup_submitted'),
  ('account.approved'),
  ('account.rejected'),
  ('invitation.created'),
  ('invitation.revoked'),
  ('invitation.resent'),
  ('invitation.accepted'),
  ('member.consent_changed')
on conflict do nothing;

select internal.register_require_audit('public.invitations', 'invitation', 'id',
  array['invitation.created', 'invitation.revoked', 'invitation.resent', 'invitation.accepted']);
select internal.register_require_audit('public.signup_requests', 'member', 'user_id',
  array['account.signup_submitted', 'account.approved', 'account.rejected']);
