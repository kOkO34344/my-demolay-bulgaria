-- M2i.2: the audit action of accepting the current legal documents again, and the commit-time guard of member_consents learns it.
-- The guard list is repeated in full (register_require_audit replaces the whole list) with the one new action appended.
insert into app.audit_actions (code) values ('member.consents_reaccepted') on conflict do nothing;

select internal.register_require_audit('public.member_consents', 'member', 'user_id',
  array['member.consent_changed', 'account.signup_submitted', 'account.approved', 'account.rejected', 'member.status_changed',
        'parent.consent_given', 'member.consents_reaccepted']);
