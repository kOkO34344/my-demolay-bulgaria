-- Accounts fixtures (M3.5). Fictional only: @example.org, +359000..., persona keys from the catalogue.
-- Invitation tokens: the plaintext appears only in the tests ('seed-token-<name>'); the seed stores
-- their sha256 hashes. Reference clock of the tests: 2026-06-01.
set local dm.seeding = 'on';

-- A stale consent version (not current): the stale-version case of signup_start.
insert into public.consent_documents (kind, version, is_current, published_at) values ('privacy', '2026-12', false, '2026-12-01T00:00:00Z');

-- u-s11 (pending, ch-1, born 2012-01-15) waits for a verifier.
insert into public.signup_requests (user_id, chapter_id, submitted_at, email_verified_at, phone_verified_at, claimed_dem_id)
values (tests.uid('u-s11'), 'c0a00000-0000-4000-8000-000000000001', '2026-05-30T10:00:00Z', '2026-05-30T09:55:00Z', '2026-05-30T09:56:00Z', 'DEM-SEED-1101');

-- Invitations. pending / pre-approved ones live until 2099 so that the audited-RPC registry works at any date.
insert into public.invitations (id, token_hash, email, first_name, last_name, member_type, chapter_id, dem_id, child_dem_id,
                                invited_by, inviter_name, pre_approved, status, created_at, expires_at, accepted_at, accepted_user_id, revoked_at) values
  ('70000000-0000-4000-8000-000000000001', internal.invitation_token_hash('seed-token-pending'), 'pending.invitee@example.org', 'Petya', 'Pending',
   'active', 'c0a00000-0000-4000-8000-000000000001', 'DEM-SEED-1001', null, tests.uid('u-officer'),
   (select internal.loc(display_name_en, display_name_bg) from public.members where user_id = tests.uid('u-officer')),
   false, 'pending', '2026-05-25T08:00:00Z', '2099-01-01T00:00:00Z', null, null, null),
  ('70000000-0000-4000-8000-000000000002', internal.invitation_token_hash('seed-token-pre-active'), 'pre.active@example.org', 'Preda', 'Active',
   'active', 'c0a00000-0000-4000-8000-000000000001', 'DEM-SEED-1002', null, tests.uid('u-national-officer'),
   (select internal.loc(display_name_en, display_name_bg) from public.members where user_id = tests.uid('u-national-officer')),
   true, 'pending', '2026-05-25T08:00:00Z', '2099-01-01T00:00:00Z', null, null, null),
  ('70000000-0000-4000-8000-000000000003', internal.invitation_token_hash('seed-token-pre-parent'), 'pre.parent@example.org', 'Parenta', 'Guardian',
   'parent', 'c0a00000-0000-4000-8000-000000000001', null, (select dem_id from public.members where user_id = tests.uid('u-s03')), tests.uid('u-national-officer'),
   (select internal.loc(display_name_en, display_name_bg) from public.members where user_id = tests.uid('u-national-officer')),
   true, 'pending', '2026-05-25T08:00:00Z', '2099-01-01T00:00:00Z', null, null, null),
  ('70000000-0000-4000-8000-000000000004', internal.invitation_token_hash('seed-token-revoked'), 'revoked.invitee@example.org', 'Rada', 'Revoked',
   'active', 'c0a00000-0000-4000-8000-000000000001', 'DEM-SEED-1004', null, tests.uid('u-officer'),
   (select internal.loc(display_name_en, display_name_bg) from public.members where user_id = tests.uid('u-officer')),
   false, 'revoked', '2026-05-20T08:00:00Z', '2099-01-01T00:00:00Z', null, null, '2026-05-21T08:00:00Z'),
  ('70000000-0000-4000-8000-000000000005', internal.invitation_token_hash('seed-token-expired'), 'expired.invitee@example.org', 'Elena', 'Expired',
   'active', 'c0a00000-0000-4000-8000-000000000001', 'DEM-SEED-1005', null, tests.uid('u-officer'),
   (select internal.loc(display_name_en, display_name_bg) from public.members where user_id = tests.uid('u-officer')),
   false, 'pending', '2026-04-10T08:00:00Z', '2026-04-24T08:00:00Z', null, null, null),
  ('70000000-0000-4000-8000-000000000006', internal.invitation_token_hash('seed-token-accepted'), 'accepted.invitee@example.org', 'Atanas', 'Accepted',
   'active', 'c0a00000-0000-4000-8000-000000000001', null, null, tests.uid('u-officer'),
   (select internal.loc(display_name_en, display_name_bg) from public.members where user_id = tests.uid('u-officer')),
   false, 'accepted', '2026-05-01T08:00:00Z', '2099-01-01T00:00:00Z', '2026-05-02T08:00:00Z', tests.uid('x-adult-member'), null),
  -- a ch-2 invitation: the ch-2 chairman sees it, ch-1 staff do not
  ('70000000-0000-4000-8000-000000000007', internal.invitation_token_hash('seed-token-ch2'), 'ch2.invitee@example.org', 'Chavdar', 'Second',
   'active', 'c0a00000-0000-4000-8000-000000000002', 'DEM-SEED-1007', null, tests.uid('x-ch2-chairman'),
   (select internal.loc(display_name_en, display_name_bg) from public.members where user_id = tests.uid('x-ch2-chairman')),
   false, 'pending', '2026-05-25T08:00:00Z', '2099-01-01T00:00:00Z', null, null, null);

-- Onboarding answers. ch-1: 7 respondents (cells: leadership 7, service 5, sports 4, arts 3) and one skipped row.
-- ch-2: 2 respondents among 6 members (answers must be suppressed). One parent offers help (counted in help offers only).
insert into public.onboarding_answers (user_id, member_type, interests, availability, help_offers, completed_at, skipped_at)
select tests.uid(v.p), 'active', v.interests, v.availability, v.help, '2026-05-20T10:00:00Z', null
  from (values
    ('u-s01', array['leadership', 'service', 'sports'], array['saturdays', 'weekday_evenings'], array['event_help', 'photography']),
    ('u-s03', array['leadership', 'service', 'sports'], array['saturdays'], array['event_help']),
    ('u-s05', array['leadership', 'service', 'arts'], array['saturdays', 'sundays'], array['event_help']),
    ('u-s08', array['leadership', 'service', 'arts'], array['saturdays'], array['event_help', 'photography']),
    ('u-s09', array['leadership', 'service', 'sports'], array['saturdays'], array['event_help', 'photography']),
    ('u-member', array['leadership', 'sports', 'arts'], array['saturdays', 'school_holidays'], array['photography']),
    ('x-adult-member', array['leadership'], array['saturdays'], array['event_help']),
    ('u-p01', array['leadership'], array['sundays'], array['event_help']),
    ('u-p02', array['social'], array['sundays'], array[]::text[])
  ) as v(p, interests, availability, help);
insert into public.onboarding_answers (user_id, member_type, skipped_at) values (tests.uid('u-officer'), 'active', '2026-05-21T10:00:00Z');
insert into public.onboarding_answers (user_id, member_type, interests, availability, help_offers, completed_at)
values (tests.uid('u-par1'), 'parent', '{}', '{}', array['driving', 'event_help'], '2026-05-22T10:00:00Z');

-- A verified signup draft and its (not yet linked) GoTrue user: the audited-RPC registry and the signup tests finalize it.
insert into auth.users (id, email) values ('70000000-0000-4000-8000-0000000000a1', 'seed.draft@example.org');
insert into public.signup_drafts (id, member_type, first_name, last_name, birth_date, chapter_id, dem_id, email, phone, password_hash,
                                  consents, email_code_hash, phone_code_hash, expires_at, last_sent_at, verified_at)
values ('70000000-0000-4000-8000-0000000000d1', 'active', 'Sedmina', 'Draft', '2009-03-03', 'c0a00000-0000-4000-8000-000000000001', 'DEM-SEED-1201',
        'seed.draft@example.org', '+359000000901', extensions.crypt('SeedPassw0rd!', extensions.gen_salt('bf', 4)),
        '{"privacy":"2026-09","terms":"2026-09"}', '\x01'::bytea, '\x02'::bytea, '2099-01-01T00:00:00Z', '2026-05-30T10:00:00Z', '2026-05-30T10:01:00Z');

-- Lint allowlists (domain and reason are mandatory).
insert into tests.lint_allow (kind, name, domain, reason) values
  ('anon_object', 'public.consent_documents', 'accounts', 'Consent document versions are public reference data shown on the signup form.'),
  ('using_true', 'public.consent_documents', 'accounts', 'Reference data without personal content, readable by anon and authenticated.'),
  ('anon_function', 'public.signup_options', 'accounts', 'The signup form needs the active chapters and consent versions before anyone is signed in.'),
  ('anon_function', 'public.invitation_preview', 'accounts', 'A visitor following an invitation link is not signed in; the preview is slim and non-identifying.'),
  ('service_function', 'public.signup_start', 'accounts', 'Called by the signup edge function (service role) with code hashes.'),
  ('service_function', 'public.signup_resend', 'accounts', 'Called by the signup edge function (service role) with new code hashes.'),
  ('service_function', 'public.signup_verify', 'accounts', 'Called by the signup edge function (service role) with code hashes.'),
  ('service_function', 'public.signup_finalize', 'accounts', 'Called by the signup edge function after it created the GoTrue user; takes the new user id.'),
  ('service_function', 'public.purge_expired_accounts_data', 'accounts', 'Scheduled cleanup of expired drafts and rate-limit counters (service or cron).'),
  ('service_function', 'public.service_person_import', 'people', 'Called by the sysadmin import script (service role); the actor must hold system.manage.'),
  ('service_function', 'public.service_event_import', 'events', 'Called by the sysadmin past-events import script (service role); the actor must hold system.manage.'),
  ('service_function', 'public.service_resource_import', 'resources', 'Called by the sysadmin library import script (service role); the actor must hold system.manage.'),
  ('service_function', 'public.service_wave_claim_batch', 'people', 'Called by the claim-send function (service role) to open a wave and send claim links; returns each token once.'),
  ('service_function', 'public.service_senior_transition_run', 'people', 'Called by the scheduled senior job (service role): moves active members of 21 or more to senior.'),
  ('service_function', 'public.service_bootstrap_first_admin', 'bootstrap', 'Called once by the production bootstrap script (service role): creates the first system administrator while none exists.'),
  ('service_function', 'public.service_chapter_create', 'bootstrap', 'Called by the production bootstrap script (service role): creates a chapter and maps its registry code; the actor must hold system.manage.');

-- Audited-RPC registry (read by 72_meta_audit). One row per RPC name: verification_decide is registered with its reject branch (u-s11 is 14: an approval goes through minor_review_decide).
insert into tests.audited_rpcs (rpc, action, persona, args) values
  ('verification_decide', 'account.rejected', 'u-national-officer',
   '{"p_user_id":"uid:u-s11","p_decision":"reject","p_reason":"Registry meta-test"}'),
  ('invitation_create', 'invitation.created', 'u-officer',
   '{"p":{"email":"meta.invitee@example.org","firstName":"Meta","lastName":"Invitee","memberType":"active","chapterId":"c0a00000-0000-4000-8000-000000000001","demId":"DEM-META-0001"}}'),
  ('invitation_revoke', 'invitation.revoked', 'u-officer', '{"p_id":"70000000-0000-4000-8000-000000000001"}'),
  ('invitation_resend', 'invitation.resent', 'u-officer', '{"p_id":"70000000-0000-4000-8000-000000000002"}'),
  ('consent_set', 'member.consent_changed', 'x-adult-member', '{"p_kind":"photo","p_accepted":true}'),
  ('signup_finalize', 'account.signup_submitted', 'service',
   '{"p_signup_id":"70000000-0000-4000-8000-0000000000d1","p_auth_user_id":"70000000-0000-4000-8000-0000000000a1"}');

-- No trailing reset: the seed gate must still be on when the deferred require_audit triggers run at commit.
-- `set local` ends with the transaction.
