-- Audit action codes of the people registry (M2d.0 (a)) and the commit-time guards of this band.
--  * rollout_waves is guarded (entity wave, key = the wave number): a wave opens, reminds and closes only with a
--    wave.* audit row in the same transaction.
--  * invitations keeps its guard for staff invitations only: claim and minor-claim invitations are created in
--    batches by service_wave_claim_batch (one wave.opened or wave.reminded row per call) and by signup_finalize
--    (one parent.invited row), so a per-row key match does not apply to them.
--  * parent_child_links, members, member_private and member_consents gain the actions this band writes for them (the lists of the
--    foundation are repeated in full: register_require_audit replaces the list).
--  * person_records, person_restricted and member_enrichment are not guarded per row: the import writes up to a
--    hundred people under one person.imported row and a wave assigns up to two hundred under one wave.assigned
--    row, and enrichment is self-service data like onboarding_answers.

insert into app.audit_actions (code) values
  ('person.imported'),
  ('person.viewed'),
  ('person.restricted_viewed'),
  ('person.updated'),
  ('person.chapter_listed'),
  ('person.birth_date_supplied'),
  ('person.claim_sent'),
  ('person.claimed'),
  ('wave.opened'),
  ('wave.reminded'),
  ('wave.closed'),
  ('wave.assigned'),
  ('parent.invited'),
  ('parent.linked'),
  ('parent.consent_given'),
  ('minor.review_approved'),
  ('minor.review_rejected'),
  ('member.promoted_senior'),
  ('enrichment.viewed')
on conflict do nothing;

select internal.register_require_audit('public.rollout_waves', 'wave', 'wave',
  array['wave.opened', 'wave.reminded', 'wave.closed']);

drop trigger require_audit on public.invitations;
create constraint trigger require_audit after insert or update on public.invitations
  deferrable initially deferred for each row
  when (new.kind = 'staff')
  execute function internal.require_audit();

select internal.register_require_audit('public.members', 'member', 'user_id',
  array['member.status_changed', 'member.profile_updated', 'member.phone_changed', 'member.email_changed',
        'member.consent_changed', 'account.signup_submitted', 'account.approved', 'account.rejected',
        'invitation.accepted', 'member.promoted_senior']);
select internal.register_require_audit('public.member_private', 'member', 'user_id',
  array['account.signup_submitted', 'account.approved', 'account.rejected', 'member.phone_changed', 'member.email_changed',
        'person.birth_date_supplied', 'member.profile_updated']);
select internal.register_require_audit('public.member_consents', 'member', 'user_id',
  array['member.consent_changed', 'account.signup_submitted', 'account.approved', 'account.rejected', 'member.status_changed',
        'parent.consent_given']);
select internal.register_require_audit('public.parent_child_links', 'member', 'parent_id',
  array['account.approved', 'invitation.accepted', 'minor.review_approved', 'parent.linked']);
