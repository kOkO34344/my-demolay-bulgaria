# Decisions

Append only. Newest at the bottom. Each entry states what was decided, why, and where it came from.

---

## 2026-09-14 / 15 — Project brief (source: BRIEF.md, ROADMAP.md, ROLES-AND-PERMISSIONS.md, DESIGN-SYSTEM.md)

- Build order is fixed: identity first, money second, communication last. Phase 4 decommissions the rented app.
- Minimum age 14. Date of birth mandatory. Public copy reads 14 to 21. The transition to senior at 21 is flagged automatically and actioned by a human.
- Data stays in the EU. Controller is Foundation DeMolay Bulgaria. Real member data exists in production only.
- Access rules live in the database (row level security), not in screens.
- Access has two dimensions: member type (what a person sees) and zero or more roles (what a person does).
- Role assignment belongs to system administrators alone. Every administrative action is logged.
- Identity follows the DeMolay International Brand Center strictly. DESIGN-SYSTEM.md is binding.
- Every user-facing string exists in Bulgarian and English. Mobile first.
- Nobody pushes to main. The product owner approves every merge.

## 2026-09-22 — Review of the one-page HTML draft (source: meeting recording, internal)

Public website:
- The one-pager is the content base; the site becomes multi-page, one page per section, each reworked.
- The navigation carries a prominent "Join" call to action and a separate member "Log in".
- The "Order of DeMolay, part of DeMolay International" subtitle moves out of the hero. The DeMolay International logo sits in the footer and links to the DI site.
- The hero needs a distinctive photograph instead of a plain blue grid. Photos of members under 18 need consent, so this waits on the consent process.
- A map introduces the international structure (Region 10 / Europe) and, separately, the five chapter cities.
- A blog / articles section shows that the organisation is active (charity campaigns, balls, events). The current site's main problem is that it looks inactive.
- The enquiry form must actually deliver its data somewhere and be protected against bots. Chapter e-mail addresses must not be scrapeable.
- The language toggle must work on the public site.
- Copy is rewritten by members in their own voice rather than generated, to keep it authentic.

Member area and priorities:
- The draft's "key dates" and upcoming-events UI is the visual base for the logged-in experience, with features following the role documents.
- First features: publications (feed) and the calendar, then a "for you" page of what has happened, fed by the newsletter articles.
- Fundraising is a priority ahead of the education library: parents should be able to subscribe to a recurring monthly donation (5 to 50 EUR). One-off donations remain possible.
- Charity is public. Mentorship, coaching and ritual stay inner-circle (member area only).
- Next step: apply the design system (colours, fonts, logos) and start the backend: database, login, data model.

## 2026-10-13 — Prototype realigned with the brief

- The prototype keeps its stack (Vite, React, mock in-browser backend). The brief's production stack (Next.js, Supabase Frankfurt, Vercel, Stripe, Resend) applies to the real backend, which the repository and hook layer are shaped to swap in.
- The access model is replaced: member types `active`, `senior`, `advisor`, `parent` plus the brief's national and chapter roles, with grants that reproduce ROLES-AND-PERMISSIONS.md §4. The policy engine (grants, scopes, special assignments) is kept.
- Palette, typography and copy follow DESIGN-SYSTEM.md: DI colours only, Lato / Crimson Pro / Bebas Neue self-hosted, age 14 to 21.
- The dark theme is the one deviation from DI: DI defines no dark palette, so dark surfaces are darker steps of Oxford Blue shade with Crown Gold shade as the accent.
- The Bulgarian seal stays in the app chrome until the jurisdictional logo request (DESIGN-SYSTEM.md §11.1) is answered. Switching to the DI lockup plus a Lato wordmark needs product-owner approval.
- Not built in the prototype yet: signup with verification and consent capture, the administrator verification queue UI, the onboarding questionnaire, payments and dues, helpdesk, mass email and the public website. Their permissions exist and are marked with the phase they belong to.

## 2026-10-13 — Cyrillic coverage of the brand typefaces

- DESIGN-SYSTEM.md §4 says Lato and Crimson Pro ship Cyrillic. The Google Fonts / Fontsource builds of both are Latin only, and Crimson Pro has no Cyrillic in any build.
- Lato: we self-host the official Lato 2.015 build, which includes Cyrillic, subset to Latin + Cyrillic (`src/assets/fonts/lato`). Licence is OFL 1.1.
- Crimson Pro: kept for Latin. Cyrillic glyphs fall back to EB Garamond, an OFL Garamond-family serif close to Crimson's proportions. To be confirmed by the product owner; alternatives are a single serif with Cyrillic (Source Serif 4, PT Serif) or Lato Bold for Bulgarian headings.
- Bebas Neue: handled as the brief specifies (Lato Black, uppercase, wide tracking for Bulgarian).
- Interface chrome (navigation, toolbars, codes) uses Lato Bold. Page, card and dialog titles use Crimson Pro. Date numerals use Bebas Neue.

## 2026-10-13 — Reading the permission matrix (ROLES-AND-PERMISSIONS.md §4)

Where the matrix is silent or ambiguous, the prototype does the following. Each point is open to correction by the product owner.

- "Pay own dues" lists parents only. Following BRIEF.md and ROADMAP.md §3 (dues paid "by active members or by the parent linked to them"), active members, seniors and advisors also pay their own dues; parents pay for their linked children.
- Publishing a draft event is its approval: `event.approve` gates publishing and cancelling. The Master Councillor creates chapter events as drafts that the Chapter Chairman approves.
- "Upload chapter minutes" is chapter-level document upload. The National Coordinator uploads national documents only; the National Master Councillor publishes national posts only.
- Permissions outside the matrix follow the nearest row: attendance with event creation (and the Chapter Secretary), contact data and chapter details with roster management, translations and chapter notifications with publishing, national notifications with mass email, seeing role holders with account approval.
- The audit log and special (time-boxed) permissions belong to system administrators, because both rows sit with role assignment.
- The "advisor" role carries no grants beyond the advisor member type; it records the general advisor post.
- A parent sees no My Chapter page, because that page contains the directory.
- A position from the member registry yields at most one role; ritual offices (Chaplain, Marshal, Standard Bearer and the like) yield none. System administrators add further roles by hand. Ending a role keeps it as history.
- Suspension and expulsion end every role immediately; reactivation does not restore them.

## 2026-10-13 — Member screens: feed, calendar and Home first

- The Phase 1 foundation built the mock backend and the app shell; the feature pages were placeholders. Screens are now built in the order the 2026-09-22 review set: publications (feed) and the calendar, with Home built on the draft's "key dates" idea.
- Built: Home (greeting, next four key dates with how many still need a reply, three latest posts), the news feed and post page, the events list and event page with RSVP and add to calendar.
- Event items follow DESIGN-SYSTEM.md §6: Oxford left border by default, Ruby when the event starts within 24 hours, Beacon when an explicit registration deadline closes within 72 hours. Each flag is also written out in text.
- Bilingual content missing in the reader's language falls back to the other language with a visible "Not translated yet" note and the correct `lang` attribute.
- Not yet: the seven obligatory days in the calendar (the dates are not in the brief and are not invented here), "posts from Europe" as a feed scope, and the post and event editors.

## 2026-10-13 — Signup and the verification queue

Built per BRIEF.md › Login: open signup with email and phone verification and consent capture, then the administrator verification queue. Points the brief leaves open, each open to correction by the product owner:

- The email address is the username. One code by email and one by SMS, valid 30 minutes, five wrong attempts discard the signup. The prototype shows the codes on screen.
- An email that already has an account gets the same answers and no second account, so signup never reveals who is registered. Production would email the owner instead.
- Privacy notice and terms are required. Photo consent is a free choice (consent tied to a service is not freely given), recorded only when given. Each consent stores its document version and time; the documents themselves are still owed by the Executive Director (ROADMAP.md §8), so version `2026-09` is a placeholder.
- Ages: nobody under 14, advisors and parents 18 or over. An "active member" of 21+ or a "senior" under 21 is not blocked; the verifier sees it flagged, because the move to senior is actioned by a person.
- A parent enters their child's DeM ID. Approval links them to the member holding it; a parent whose child is not found cannot be approved yet.
- The member list itself (the DeMolay International export) is not in the system yet (ROADMAP.md §8), so verification is a human comparison. The automatic checks only help: age against member type, a DeM ID already held by another account, and the parent's child.
- Verifiers are the holders of account.verify: system administrators, Executive Director, National Representative, National Secretary and National Coordinator. Each new signup notifies them.
- Rejecting needs a reason and deletes the account and the personal data entered; the audit log keeps the decision and the name. Approving records the DeM ID (or the parent link) and notifies the member.
- Not yet: invitation by an administrator (the second route in the brief) and the onboarding questionnaire.

## 2026-10-13 — Invitations

The brief's second route in ("invitation by an administrator"; ROADMAP.md §4 maps "Invite friends" to administrator and officer invitations). As built, open to correction by the product owner:

- Who may invite: anyone who manages a chapter's roster or approves new accounts, for the chapters in their scope (Chapter Chairman and Secretary for their chapter; national officers with those rights everywhere). There is no separate "invite" row in the permission matrix, so no new permission was added.
- The invitation fixes the email, member type and chapter; names and DeM ID are prefilled and editable. Following the link stands in for the email code; the phone is still confirmed by SMS, so both contacts are verified as the brief requires.
- An invitation from someone who may approve accounts (account.verify) is pre-approved: the account opens on signup. Other invitations end in the verification queue, which shows who invited the person. A pre-approved parent whose child's DeM ID matches nobody still goes to the queue.
- Links are valid for 14 days and can be revoked. One open invitation per email address; an address that already has an account cannot be invited. The prototype shows the link to share instead of sending email.

## 2026-10-13 — Onboarding questionnaire

BRIEF.md › Login: "An onboarding questionnaire follows, varying by member type, and feeds event planning"; ROADMAP.md §3: "interests, age band and availability". As built, open to correction by the product owner:

- Three questions: interests, when people are usually free, and how they could help. Active members and seniors must pick at least one interest and one time; advisors are asked which activities they could help run (optional) and when they are free; parents are not asked about interests, only (optionally) about time and help such as driving or fundraising. The option lists are a first proposal for the product owner to edit.
- Age band is not asked: it is derived from the date of birth already on file (14–17, 18–20, 21–29, 30+).
- After the first sign-in each person is sent to the questionnaire once and back to the page they wanted. "Later" stops the redirect and leaves a reminder on Home. Answers can be changed at any time.
- Event planners (event.create; chapter planners for their chapter, national planners for all) see totals on the Events page: how many answered, top interests, free times and age bands. Nobody sees another person's answers.
- Seeded accounts already have answers so the demo is not interrupted; new signups and invitees get the questionnaire.

## 2026-10-15 — Post editor, approval queue, photos, Europe and the public news page

BRIEF.md › Phase 1: "Feed with approval flow. Posts with photos, scoped national, chapter or Europe, optionally mirrored to the public news page"; ROADMAP.md §4: "New post" and "Draft posts". As built, open to correction by the product owner:

- One Content page for everyone who writes posts. "My posts" holds a person's drafts, submissions and returned posts (the Senior and Junior Councillors and the Chapter Secretary can submit but not approve, so they had nowhere to find their drafts). Approvers also get "To review", and publishers and approvers get "All posts".
- Europe is a third kind of audience next to national and chapter, for news from DeMolay Europe. It is handled like national content: whoever may publish national posts may publish it, every member and parent reads it, and the feed has a Europe filter. Who owns Europe posts is not in the brief; the national officers are the nearest owners.
- A post can ask to be shown on the public news page. The public site does not exist yet, so the request and its sign-off are recorded now and the public page will read them. A post goes public when it is published, if the author is an adult. If the author is under 18 (or their date of birth is unknown), an adult who may approve posts for that audience has to sign it off. When such an approver publishes it, that counts as the sign-off. When a Master Councillor publishes it (they may publish but not approve), the post goes live for members and waits; the chapter's adult approvers are notified and see it in "To review". Ages stay on the server, and the screens only see the result.
- Changing what the public page would show (the text, the audience, the request) needs a fresh sign-off. Leaving "published" (returning, withdrawing or restoring) drops the sign-off. Leadership-only posts cannot go public.
- Photos stay in the member area and never go on the public site (BRIEF.md › Constraints 6). Up to six per post. Each needs a description in English and Bulgarian before the post is submitted or published, for screen readers. The editor reminds authors to add only photos of members with photo consent.
- With no file storage yet, photos are shrunk in the browser to JPEGs of at most 1600 px and kept in the session database. The real backend uploads the original and serves resized copies. A session holding many photos can outgrow the browser's session storage, so a reload may then lose the newest changes.

## 2026-11-30: Production architecture

The project has the green light for production. As decided by the build team, and open to correction by the product owner:

- **Monorepo (npm workspaces).** One repository holds the member area (`apps/member`), the public website (`apps/web`), shared code (`packages/*`) and the database (`supabase/`). This keeps the brief's "one codebase, two faces".
- **The member area stays a Vite + React single-page app; it is not rewritten in Next.js.**
  - The brief names Next.js for the stack. The member area is never indexed, so it gains nothing from server rendering.
  - Rewriting it would delay every Phase 1 feature by weeks.
  - Its data layer is already built to swap the mock backend for the real one behind the same repository interfaces.
- **The public website is built with Next.js**, as the brief says, for search indexing, bilingual routes and the server-side enquiry form.
- **Backend: Supabase in Frankfurt.**
  - Auth: email and phone, both verified.
  - Postgres with row level security on every table. This is the security boundary, so the screens only reflect it (brief constraint 3).
  - Storage for photos and documents.
  - Edge functions for email (Resend), SMS codes and ritual watermarking.
  - The permission matrix is generated into the database from the same source as the app's policy, so the two cannot drift.
- **Proposed addresses:** `demolay.bg` for the public site and `my.demolay.bg` for the member area. Two Vercel projects deploy from the one repository.
- **Demo data stays out of production.** Builds for the real backend contain no demo accounts or seed data, and CI checks this. Demo mode is on only for local development and tests.
- **Error reporting uses Sentry's EU region** with personal data removed before sending.
- **Estimated running cost:** €55–75 a month at 100 users, under the €100 cap. Supabase Pro, Vercel Pro and the SMS volume make up most of it.

## 2026-12-02: M2a Member screens

Recorded before the M2a build; each entry is open to correction by the product owner. The reasoning is in [milestones/M2a.md](milestones/M2a.md) ("Decisions this milestone records" and "Mock fixes").

1. A changed phone number takes effect only after a one-time code is confirmed; the old verified number stays until then (bug 6).
2. The `allowMessages` switch is hidden for everyone until Phase 3; the stored value is kept (bug 9).
3. Message-type notifications are hidden from the list, bell and badges (bug 9).
4. Notifications in the `account` category cannot be switched off in-app.
5. Category `rituals` can only be uploaded by national-scope uploaders. This is a **new rule, not a row in the permission matrix** (`docs/ROLES-AND-PERMISSIONS.md` has only "Upload national document" and the read rows); a ritual row is added to the matrix only through the product owner. Ritual downloads are audited and carry a per-reader watermark label in the ticket (real watermarking is M4).
6. Chapter staff cannot move a member out of `expelled`; only national scope can. `suspended` and `expelled` end role and special assignments.
7. Consent withdrawal is not built in M2a; the profile only displays consents and explains how to withdraw.
8. The roster, drawer and search never expose `username` or email to anyone without `member.profile.read` (bug 2). The brief's "national officers see all chapters" applies to roles that hold `member.access.manage` (not `nat_coord`, who uses `/verification`).
9. Messaging is disabled in the repository, not only in the screens: `sendMessage` is forbidden for everyone and `listMyMessages` is empty until Phase 3; M3 creates no messages table or RPC before then. `canContact` no longer exists in the directory projection.
10. `members.list` and `members.get` (other members) require `member.access.manage`; treasurer, councillors and `nat_coord` keep `chapter.directory.read` for the directory only. M2c may reintroduce a narrower, separately specified read for the roles screen (`role.read`).
11. The reason for a status change is recorded in the audit log only (visible to chapter staff and auditors) and is **not** copied into the member's notification; it is 5 to 300 characters, and the dialog warns against health, family or other personal details and against naming other minors. This is the safer option for minors' data.
12. Profile photos appear in the directory and roster only for members who have a `photo` consent record, and the avatar upload is disabled without one (the brief records photo consent at signup).
13. Plain members see only active member count, leader count and upcoming events for their chapter; total count, pending approvals and last activity are for holders of `chapter.directory.read`.
14. An expelled account sees a neutral "This account cannot sign in. Contact your chapter." message, which does not say why.

## 2026-12-02: M3 Supabase core

Recorded before the M3 build; each entry is open to correction by the product owner. The reasoning is in [milestones/M3.md](milestones/M3.md) ("Decisions" and each item's section); the questions that go with them are in its "Open questions for the product owner".

1. **Schemas.** `public` (tables, views, RPCs; the only API schema), `app` (reference data and uid-less policy helpers), `internal` (uid-taking and side-effect functions, no grants), `tests` (seed-created). Old names (`authz`, `private`, `account_status`, `app.write_audit`) are retired and mapped by the compat table.
2. **One member status column** `members.status in ('pending','active','suspended','expelled')`. Locked accounts hold zero grants, evaluated live from the table. JWT claims are UI hints only.
3. **Writes only through RPCs.** No write grants for `authenticated`. `members_guard` (current-user check) and the deferred `require_audit` trigger make bypass or an unaudited write fail at commit.
4. **Column-level SELECT on `members`** (no `dem_id`, `status_reason`, `bio`). `member_private` own-row only. Staff read it through audited `get_member` (`member.private_viewed`).
5. **Error codes** `PT401/403/404/409/422` through `internal.raise_*`, with i18n keys as messages and existence masking.
6. **Audit log:** append-only, sha256 hash chain with genesis zero hash and contiguous `seq`; unique `(actor_id, request_id)`. The chain serializes audited transactions, so bulk writers must batch. Audit summary keys (`messages.audit.*`) are never renamed or removed.
7. **Migration bands and prefix.** Versions are `20260101` + band + sequence (14 digits), so every later real timestamp sorts after the whole M3 set. M3 is applied to a remote only after all items have merged. Generated authz migrations use band 00 until `supabase/.remote-applied` exists (created by M4 at the first remote apply) and real UTC timestamps afterwards.
8. **Test clock and helpers** are seed-only, gated by `internal.settings('env')='test'`; internal functions take an explicit `at`.
9. **Three stages.** Stage 1 is the complete foundation (M3.0, no stubs, no P0/P1 split), stage 2 the six domains in parallel (M3.1 to M3.6), stage 3 a small integration item (M3.7) that owns the few objects needing two domains' tables (`chapter_summaries`, the translation-review feature, cross-domain constraints). The draft's "integrator" role does not exist in `build-milestone.js`.
10. **One owner per object, no stubs, no `create or replace` of another item's function.** The foundation owns the final `notify_users`, `notification_prefs` and `email_outbox`; accounts alone owns `onboarding_insights` and `activate_pending`; the foundation's `set_member_status` never activates a pending member; M3.7 owns the translation feature and `chapter_summaries`.
11. **Localized columns** stay `*_en/_bg`; builders emit `{en,bg}`. `Chapter.meeting` is nullable in the SQL output and expressed as a zod override.
12. **Hook** blocks pending, suspended, expelled and missing members at sign-in and refresh, and performs no writes. Pending users learn their state from the signup flow and the `account_pending` error. `set_member_status` also bans and revokes sessions in the same transaction. `jwt_expiry` is 900 s.
13. **Special assignments** may grant only an allowlist of ten low-risk permissions (`event.create`, `event.update`, `event.participants.read`, `attendance.read`, `attendance.manage`, `resource.upload`, `post.create`, `post.update`, `post.submit`, `translation.create`), enforced in TS `policy.canCreateSpecialAssignment` and in SQL from the generated table `app.special_assignable_permissions`, replacing the draft denylist whose wildcards could never match. They last at most 180 days and are revoked, not suspended, when the holder is locked. Safer for minors' data.
14. **Status changes.** The rank guard has no national exception (the target's highest role rank must be strictly below the caller's unless the caller holds `system.manage`); the last active system administrator cannot be locked (`internal.would_orphan_system_admin`); reinstatement clears `banned_until`; roles end on lock and are not restored; pending accounts leave pending only through accounts' `activate_pending` or rejection.
15. **Members table visibility.** Own row; `member.access.manage` or `role.read` holders see any status in their chapter; `chapter.directory.read` holders (roster officers, including minor officers) see only active, directory-listed members directly. This is stricter than the mock roster, which shows all statuses to roster viewers.
16. **Avatars** are readable only by the owner, by active `chapter.read` holders (never parents) of the owner's chapter for active directory-listed members, and by `member.access.manage` staff; `person_ref` withholds the avatar of members who hid themselves while names still appear in bylines and participant lists. Avatar object names are unguessable uuid paths, but the policy, not secrecy, is the control.
17. **Parent approval** requires verifier authority over both the applicant's chapter and the child's chapter, and `verification_list` reveals child details only inside the verifier's scope.
18. **Registry-mapped roles** require an identity match: `sha256(DeM ID, birth date, normalized last name)` stored in `registry_people.identity_key` must equal the member's own data; parents are excluded; mismatches become an `identity_mismatch` exception.
19. **Audit reads** (`audit_list`, `audit_for_entity`, `audit_for_member`) follow the matrix: `audit.read.chapter` / `audit.read.national` only (system administrators today). The mock's manager entity history is not reproduced in the database.
20. **Contact changes and codes.** Phone and email changes use GoTrue's native confirmed flows only; the SQL phone-change OTP is dropped; `sync_member_contact` writes only confirmed values. Signup and verification codes are generated and HMAC'd in the edge function; SQL stores and compares hashes only and holds no pepper.
21. **Idempotency.** `audit_log` has unique `(actor_id, request_id)` where not null; a replay by the same actor and action re-authorizes and returns a freshly built DTO with no second write; the same id with another action by the same actor raises `PT409`.
22. **Seeds** use an explicit gate (`dm.seeding` GUC plus the `env=test` settings row) that only the `require_audit` trigger honours, instead of `session_replication_role=replica`, so maintenance triggers and foreign keys still run. If the spike disproves it, the replica fallback with explicit denormalized columns is used and recorded.
23. **Shared constants** (`MIN_REASON_LENGTH`, `MIN_AGE`, `SPECIAL_MAX_DAYS`, `INSIGHTS_MIN_GROUP`, `BROADCAST_PER_HOUR`, `LIMIT_TITLE`, `LIMIT_NOTE`, `EVENT_NOTE_MAX`) live in `apps/member/src/domain/limits.ts`, are emitted into `app.limits` by the generator, and `app.limit(key)` fails closed. Onboarding insights keep the four `AGE_BANDS` (no band merging) with per-cell and complementary suppression at k=5.
24. **No domain type edits.** M3 changes nothing under `apps/member/src/domain/types` or `schemas` except `domain/limits.ts` and the foundation's listed edits. SQL-versus-type differences are zod overrides in `supabase/contracts/<domain>.ts` and are M4 prerequisites. Entity-level visibility parity (canViewPost/Event/Resource against RLS) is deferred to M4's adapter-level scenarios; M3 proves helper parity (`chapters_for`, `holds_*`, `can_anywhere`) and enumerated visibility cases per domain.
25. **Audit hardening deferred to M4:** a daily external checkpoint of the latest audit `seq` and `row_hash` (`internal.audit_head()` ships in M3), and CSV formula-injection prefixing in the audit export client.
26. **Production data safety:** `members.is_fictional`; the production gate asserts zero fictional rows and absence of the test-env setting.
27. **Local database tooling:** one Postgres-only stack per slot (`.db-slots/<N>`, ports shifted by 1000 per slot) so parallel builders never share a database; CI uses slot 0.
28. **D-download-counter.** The resource download counter lives in `public.resource_download_counts` (an unregistered table with an upsert increment and no audit row), so the commit-time audit guard on `resources` is not triggered by downloads; open to correction by the product owner.
29. **No TS change in M3 for new audit codes and entity types.** The foundation and domains write action codes beyond `AUDIT_ACTIONS` (`member.private_viewed`, `member.phone_changed`, `member.email_changed`, `member.consent_changed`, `invitation.resent`, `audit.exported`, `notification.broadcast`, `sync.*`); `AUDIT_ACTIONS`, `ENTITY_TYPES` and the `auditActions` i18n labels grow in M4 and the comms-audit contract overrides `action` and `entityType` to `z.string()`; open to correction by the product owner.

**Item decisions:**
- **Content (M3.1):** edit rights over other people's drafts, minors as authors, the attachment cap, photo consent, self sign-off, re-notification on restore and retention follow the defaults in the spec until the owner decides. Hidden members keep their names (not their avatars) in bylines.
- **Events (M3.2):** parents see participant totals only unless they hold `event.participants.read`; `location.url` is shown only to managers and to members who replied going or maybe; repliers are notified only of material changes; event rows are never deleted; attendance has no edit window, and walk-ins on national events need an RSVP; `event_counts.pending` counts draft events awaiting approval; hidden members keep their name in participant lists, only the avatar is withheld.
- **Resources (M3.3):** a download is counted when it is authorized, in `resource_download_counts`, with no audit row; the uploader gets no new-resource notification; archived resources can be neither edited nor downloaded; ritual downloads are logged (retention open); national resources are readable "anywhere", as `canReadAddressed`; the 500 MiB cap and the ten file types stay for now (no antivirus in M3).
- **Comms and audit (M3.4):** broadcasts are limited to the announcements, events, resources and chapter categories and to 5 per hour per sender; audit export is capped at 5000 rows; audit entity history is for `audit.read.*` holders only (system administrators today); no messages table until Phase 3; retention of rejected applicants' names, notifications and audit IPs is listed as open, not implemented.
- **Accounts (M3.5):** rate-limit errors map to `PT429`; rejecting an applicant erases their data (the audit keeps member type, chapter, reason and verifier); onboarding insights use k=5 without merging age bands; the email code is always required, even for invitation links; invitation tokens are stored hashed, so staff "resend" (rotate) a link instead of copying it; each account needs its own email and phone; approving a parent needs `account.verify` over both the applicant's and the child's chapter.
- **Admin (M3.6):** mapped roles need an identity match (DeM ID, birth date and last name hash) and never go to parents; special assignments are limited to the ten allowlisted permissions; the registry column list is a proposal until a real export header is seen; an import never creates accounts; a member who leaves the registry becomes an exception, not an automatic suspension; mapping edits do not auto-apply to current holders (`reapply_position_mappings` is the explicit step).
- **Integration (M3.7):** the translation-review ledger is a projection written by triggers, and the owners' tables stay the source of truth; translation audit rows use the item's own entity type; editing the text of a published item through the queue keeps it published but clears a post's public sign-off; `mark_translation_reviewed` needs a reviewer other than the last editor (except `system.manage` holders); `chapter_summaries` is limited to `chapter.directory.read` holders; translation work sends no notifications.

## 2026-12-12: M2a build

Decisions taken while building M2a that the spec left open; each entry is open to correction by the product owner. They are in the mock and its tests, and the Supabase implementation (M3/M4) should match them.

1. **Phone change codes** last 30 minutes and allow 5 attempts, like the signup codes; the last wrong attempt discards the request. The audit entry records that the phone was changed, never the number or the code.
2. **Parents are not listed in the chapter directory**, and a parent cannot switch the listing on. The directory is for the chapter's members; a parent appears only to staff, through the roster.
3. **A status change to the same status** (for example active to active) is rejected as an invalid change instead of being silently ignored.
4. **Suspending or expelling a member ends their special permissions.** The reason stays in the audit entry only; it is not copied to the permission record or the member's notification.
5. **Untranslated text** (resources, chapter details) is shown in the other language with a visible "Not translated yet" note, instead of an empty field.
6. **Only national uploaders see the Rituals category** in the resource form; it matches the rule that only they may create or move a resource into Rituals.
7. **Notifications about messages stay hidden everywhere:** marking one as read by its id behaves as if it does not exist.

## 2026-12-13: Phone-change confirmation

Decided by the product owner on 2026-12-13.

1. **Phone changes use Supabase Auth's built-in confirmation** (its own phone-change code), as the M3 Supabase core entry, decision 20, already says. For the real backend this replaces the code rules of the M2a build entry, decision 1 (30 minutes, 5 attempts, the last wrong attempt discards the request): the code's lifetime and the limits on wrong attempts become Supabase Auth's. M4 sets the SMS code lifetime to 30 minutes (proposed; open to correction by the product owner) and brings the mock's phone-change rules into line with Supabase Auth's when it replaces the mock. The database copies a new phone number only after it is confirmed, and audits the change without the code.

## 2026-12-13: M2b Officer screens

Recorded before the M2b build; each entry is open to correction by the product owner. The product owner answered the spec's questions on 2026-12-13: entries 10, 17, 22, 23 and 24 record those answers, and the other questions keep their defaults. The reasoning and the owner questions are in [milestones/M2b.md](milestones/M2b.md) ("Decisions this milestone records", "Mock fixes" and "Questions for the product owner").

1. **Helpdesk model.** A ticket has a category (account, data, event, content, technical, other), a subject (120), a thread of messages (2000 each, at most 50), and three states: open (waiting for the helpdesk), answered (waiting for the requester), closed. The requester sees only own tickets; only holders of `helpdesk.answer` (system administrators, the Executive Director and the National Coordinator; decision 22) see the queue. Either side may close and reopen. No attachments, no photos.
2. **Helpdesk limits and privacy.** At most five open or answered tickets per person. Ticket text never goes to audit metadata, notifications (title, body, params), the e-mail outbox, query keys, titles or logs; audit entries carry ids, category and counts. **Staff reads are audited:** an answerer opening someone else's ticket (thread, requester name and chapter) writes `helpdesk.ticket_viewed` (ids only), following the `member.private_viewed` precedent; the queue list and counts are not audited. A notice sends safety concerns about a person to the chapter advisors, not the helpdesk.
3. **An answerer cannot reply to their own ticket** (`self_action`), as requester or as staff; another answerer must answer. They may close and reopen it. This follows "no officer grants themselves a role" in spirit and is open to correction. `reopen` counts toward the 5-ticket cap like `create`.
4. **Helpdesk notifications and audit.** Notifications use the existing `system` category (no eighth category, which would need a foundation migration); links carry the new entity type `ticket`. New audit actions `helpdesk.ticket_created`, `_replied`, `_closed`, `_reopened`, `_viewed` (a staff read of another person's ticket).
5. **The helpdesk database is built in M2b** (item M2b.6: band 70, slot 8, seed `95_helpdesk`, tests `88_helpdesk_*`, fragment `helpdeskDb`), because M3 deferred it to this milestone, and so M4 only writes the adapter. The same item adds the obligatory-day column and its read RPC (seed `96_event_days`, tests `88_event_days_*`). The mock is the contract, SQL follows it.
6. **Planned-phase marks dropped.** `helpdesk.create` and `helpdesk.answer` no longer show "Phase 1, not built yet" in the permission screens; this regenerates the authz reference migration, together with the grant change of decision 22.
7. **Helpdesk placement.** `/helpdesk` in the sidebar and More page for every signed-in member (including parents); `/helpdesk/queue` in the workspace group for answerers. The ticket thread is a drawer in the URL (`?ticket=`), as the members drawer.
8. **Global search is composed on the client** from the existing hooks (news, events, documents, chapter directory), minimum 2 characters, five results per group with "See all" links to the owning screens, no new database object, so the visibility rules cannot diverge from the existing RLS-backed reads. People come from the roster for viewers who may open it and from the opt-in directory for everyone else (decision 24); it never searches tickets, notifications or the audit log. The entry points are the header (a field at 1024 px and up, an icon button that expands it below) and the More page (the phone form); no keyboard shortcut. The query stays in the URL (member area, noindex, no third-party scripts) and is sent nowhere except to the repositories. M4 may replace it with a server function if the per-domain page caps become a problem.
9. **Event search matches titles and summaries only** (as M3 does), not the location name.
10. **Event editor rules.** One page for create and edit. Publishing a new event needs `event.approve` on the target (so a Master Councilor saves drafts and a Chairman or national officer publishes); the default participant visibility of a new event is "all members" (decided by the product owner, 2026-12-13; M2b.6 changes the table default to match; parents never see who replied); times are entered as Sofia wall time; the form warns when a change will notify going and maybe participants.
11. **Event image.** One optional, decorative image per event (no alt text, `alt=""`), JPEG, PNG or WebP resized in the browser, set through a separate `setImage` call after the event exists (the M3 `set_event_image` shape). `imageUrl` leaves `EventInput`. Photos of members are not to be uploaded (guidance, not enforced).
12. **Invalid transitions are conflicts.** The mock raises `ConflictError('eventsDb.errors.invalidTransition')` after the permission check, as M3 does; the UI predicates keep hiding the actions.
13. **Moving an event between chapters** is refused when it has organizer notes or attendance (M3 rule), and notifications on update go only to going and maybe participants and only for material changes.
14. **Location URL of online events** is shown only to organizers and to people who replied going or maybe (M3 decision); the mock now redacts it.
15. **Attendance sheet.** One sheet per event, editable only for published events that have started, by `attendance.manage`; only changed rows are saved; a recorded row can change among present, absent and excused but not be cleared; there is no edit window (as M3) and no walk-in entry; eligibility is active chapter members of types active, senior and advisor plus anyone with an RSVP or a record (parents never). The repository keeps returning the sheet (M4 adapter refetches).
16. **Attendance missing** means: published, started within the last 60 days, no record at all, and the viewer may manage attendance; at most the 10 newest gaps are shown (the cap applies after the gap filter, so an older gap is not hidden by newer events that have records). It is derived on the client from existing reads (no new repository method, no database object). The seeded `attendanceMissing` notification now links to the sheet; nothing generates new ones (a scheduled job is an M4 input).
17. **Seven obligatory days.** Presented from a static domain constant with real bilingual names and short descriptions taken from the national announcement. **Each chapter chooses its own dates** (decided by the product owner, 2026-12-13), so no national date is shown anywhere. Day of Comfort carries the announced season, 15 November to 31 December (the owner confirmed the 15th). Chapters mark a day by tagging an event (decision 23); "Plan this day" prefills the event editor, including the tag. The Bulgarian names are confirmed by the owner, including "Ден на комфорта", which matches every seeded text.
18. **Officer workspace** is a set of cards, each gated by its own permission and fed by existing hooks (counts are list lengths); there is no aggregate API and no translation card (no non-admin translation screen exists; M2c owns the admin one). A person who reaches the page through one permission sees only that permission's cards.
19. **Route registry.** `eventAttendance` moves into the core route registry (it was a shell-only route) so that notification links, `routeIdForPath` and `canAccessRoute` treat it like every other route.
20. **Seed.** `SCHEMA_VERSION` 7; four fictional helpdesk tickets; three seeded events tagged with a day (`ev-ch1-day-of-comfort`, `ev-ch1-past-parents-evening`, `ev-ch2-past-wreath`); no seeded helpdesk notifications or audit rows, so the M2a notification counts stay pinned.
21. **`/admin/*` is untouched by M2b.** The only shared-file edits near it are the route, nav and central language additions listed in M2b.0, none of which edit an admin id or tab.
22. **Helpdesk answerers** (decided by the product owner, 2026-12-13). `helpdesk.answer` goes to the Executive Director and the National Coordinator at national scope, besides the sysadmin. The National Representative, who shared the Executive Director's grant set, does not get it, so `roles.ts` splits the two. This deviates from the matrix in `docs/ROLES-AND-PERMISSIONS.md`, an imported document that is not edited here; `auth/matrix.ts` records the two cells with a pointer to this entry. Answerers see the requester's name and chapter, a minor's too, and every such read is audited (question 16, default kept).
23. **Obligatory-day tag** (decided by the product owner, 2026-12-13). An event may carry one of the seven days (`obligatoryDay`, nullable, one per event, any scope; several events may carry the same day). The panel shows each day's progress for the reader's home chapter in the Sofia calendar year: Held (a published, not cancelled, tagged event of the chapter has ended), Planned (one is still to come), Not planned yet. Readers who may create national events also see a chapters-by-days overview. The read is `obligatoryDayEvents(year)`, in SQL `obligatory_day_events(p_year)`. A tag change is audited in `fields` and notifies nobody. Showing the tag on the public site is an M5 input.
24. **Search over the roster** (decided by the product owner, 2026-12-13). Viewers who may open the members roster find members from it (name, chapter, member type and status; never contact data, avatar or birth date), with the roster's own scope and statuses; everyone else searches the opt-in directory. Search stays a client-side composition over existing reads.

## 2026-12-13: M2c Admin console

Recorded before the M2c build, which starts after M2b has merged; each entry is open to correction by the product owner. The product owner answered the spec's questions on 2026-12-13: entries 1, 4, 20, 25, 26, 27 and 28 record those answers. The reasoning and the owner questions are in [milestones/M2c.md](milestones/M2c.md) ("Decisions this milestone records", "Mock fixes" and "Questions for the product owner").

1. **No new routes or tabs; three guards widen** (owner answers Q3 and Q10, 2026-12-13). The ten `/admin/*` routes keep their ids, paths and tabs. M2c.0 widens `admin` (any of `system.manage`, `role.read`, `integration.read`), `adminRoles` (`role.read`) and `adminSync` (`integration.read`); every other tab still needs `system.manage`, so it stays the sysadmin's.
2. **Admin members, content and events are thin cross-chapter lists** that link to the existing roster drawer, content editor and event editor. They do not duplicate editors or status actions. Removing the three tabs is the alternative (question Q8).
3. **`/admin` stays a redirect to the first visible tab.** No overview page is built.
4. **The "sync" screen becomes "Registry import / Импорт от регистъра".** The route id `adminSync`, the path `/admin/sync`, the `sync` repository name, the `Sync*` type names and the seeded notification links stay, so notification links, tests and imports keep working; the shapes follow the M3 contract (staged file lifecycle, seven exception kinds). The simulation engine and its labels are removed. The product owner confirmed the replacement on 2026-12-13 (question Q1).
5. **The CSV is read in the browser only.** In-repo RFC 4180 parser, no new dependency; header aliases and the column list are a proposal until the real DI export header is seen; dates accepted as ISO, `DD.MM.YYYY`, `DD/MM/YYYY` and converted to ISO before sending; at most 5000 rows and 2 MB; files with email, phone or address columns are refused rather than silently dropped; raw rows are never stored on the device, and the mock keeps staged rows without names or birth dates (identity key only).
6. **A fictional sample file is offered in demo mode only** (`demoSample`, mock repository only), built from the seeded registry, so that the import can be demonstrated and tested without real data.
7. **Exception resolution actions are narrowed by kind in the UI** (display only; the repository enforces only what the database enforces). `identity_mismatch` allows only "keep local data" and "decide manually". `assign_chapter` helps future uploads only; a corrected file must be uploaded again.
8. **The special-assignment approver is collected and validated but not displayed.** The database does not persist the approver (its read shapes return the actor); the UI therefore never shows it, the audit metadata carries it, and the approver picker is limited to active **advisor and senior** members (adults), who are neither the target nor the admin (question Q5; recorded as an M3 follow-up to store it).
9. **Role and special assignment lists return views with member names** (`RoleAssignmentView`, `SpecialAssignmentView`); the M4 adapter joins names, because the database views carry none.
10. **The assign dialog's member picker uses the staff roster** (`member.access.manage`, held by the administrator who can open the screen); no narrower `role.read` read is introduced now (M2a decision 10 stays). Parents are excluded; the picker shows names and chapters only.
11. **Role assignments that come from a position cannot be ended by hand.** To change them, change the position or the mapping and use Re-apply (the database refuses `end_role` for mapped roles).
12. **Mapping edits do not change holders' roles.** "Re-apply mappings" is an explicit step needing both `role.mapping.manage` and `integration.manage`, and writes one audit entry per change.
13. **Audit screen:** raw action and entity codes are shown as the fallback when no label exists; summary params that are codes (role, scope, permission, status) are rendered through the label keys; the search box matches the summary key and params only, and says so (database semantics, Q13); an export is a CSV built in the browser, capped at 5000 rows, with formula-injection prefixing, audited as `audit.exported`, and offered only to `audit.read.national` holders. The audit vocabulary gains nine action codes and two entity types (M2c.0).
14. **Manager history of a member (M2a drawer) stays in the mock** although the database returns `[]` from `audit_for_entity` to non-auditors (M2a decision 11 lets chapter staff see the status history; M3 decision 19 limits audit reads to auditors); recorded as an M4 input and question Q7.
15. **Chapters:** the sysadmin edits the whole record (no field-level split yet); the chapter image is shown read-only and preserved on save because there is no image bucket (question Q6); description limit 2000; chapters are never deleted, only deactivated; the mock keeps extra audit metadata that the database does not write.
16. **Deactivating a chapter does not move or lock members;** the dialog says so.
17. **Translations:** the queue is paged by the repository; the editor reads the current text through the item's own hooks (`usePost`, `useEvent`, `useResource`), because the task has titles only; the four-eyes rule of the database is mirrored (reviewing needs someone other than the last editor, except the sysadmin); `translation.publish` is not used.
18. **`dbCore.errors.lastAdmin` is reworded** so that it fits both locking and ending the last administrator's role.
19. **The permissions screen is read-only** and renders the TypeScript catalogue and grants; the reference tables are not readable through the API and any change is a reviewed code change followed by `npm run db:gen`.
20. **One small database item in M2c.** M2c.9 adds the gate of decision 26 (band 80, slot 8, tests `89_registry_*`), because it closes a privilege path that the owner's answer to Q3 would otherwise open. Every other screen has its database contract in M3; the gaps found (approver column, audit manager history, chapter image and field-level update, registry file column list, `Chapter.meeting` nullability, audit vocabulary in the TS types, translation ledger last editor, a name source for `role.read` readers without roster access) are M4 inputs, listed above, not new migrations.
21. **Identity key in the mock is a stand-in keyed hash** (a small deterministic function with a per-session salt held in memory), because the mock must stay synchronous at seed time and a plain hash of a birth date could be reversed; production uses SHA-256 as decided in M3 decision 18.
22. **Published-announcement sign-off on translation edit is not mirrored in the mock.** The database clears the public sign-off when the text of a published announcement is edited (M3 D-published-edit); the mock keeps it, because changing it means editing the announcement store outside the translations item. Recorded as an M4 input (field names read by M2c.0 are listed here).
23. **The import file name is audited.** As in M3, `sync.started` carries the file name in its metadata; the uploader tells the administrator not to use personal names in file names. No other content of the file reaches the audit log.
24. **Audit drawer shows metadata through an allowlist.** Ids (`approverId`, `assignmentId`, `chapterIds`, `importId` and every key ending in `Id` or `Ids`) are hidden, so the special-assignment approver, which decision 8 keeps out of every screen, is not shown in the audit log either.
25. **The audit CSV export** contains the fixed column set (no metadata, no reasons); the summary column may name members, and the dialog says so. The product owner kept the export (Q12, 2026-12-13).
26. **Registry import by the Executive Director and the National Secretary; a system administrator applies** (decided by the product owner, 2026-12-13). Both get `integration.read` and `integration.manage` at national scope, so they can upload, check, discard, ignore exceptions and resolve them without changing a role. Applying an import and the "map to a position" resolution also need `system.manage`, in the mock and in SQL (M2c.9), because both give roles through `apply_mapped_role`, which has no rank check: without the gate an importer could raise a role, their own included, with a crafted row. The National Representative gets no import rights (the Executive Director's grant set was split from it in M2b). `integration.*` is outside the imported matrix, so only `roles.ts` changes.
27. **Read-only Roles for `role.read` holders** (decided by the product owner, 2026-12-13). The Chapter Chairman (own chapter) and the National Coordinator, the Executive Director, the National Representative and the National Secretary (national) open Administration > Roles and see the role holders and special assignments in their scope, with no actions and without the reasons (reasons are shown only to holders of `role.assign`). No other admin tab opens for them; the Permissions tab stays the sysadmin's.
28. **Answers that keep the defaults** (2026-12-13): Q2 (proposed columns until a real export arrives), Q4 (a member who leaves the registry raises an exception; nothing is suspended), Q8 (thin lists, no overview), Q12 (audit export with the warning), and Q5, Q6, Q7, Q9, Q9b, Q11, Q13, Q14 as written.

## 2026-12-13: Launch target, scale and contact details

Answers from the product owner (2026-12-13); open to correction by the product owner.

1. **Phase 1 launch target: February 2027** (milestone M6). Plans and specs are checked against this date, and the items owed from outside the code (provisioning, the Resend sending domain, the SMS provider and its DPA, the signed privacy notice and terms, the DeMolay International member export) are the main schedule risk.
2. **Scale: 50 to 150 users in the first year** (members, parents and advisors together). Admin screens page at 25 rows and need no bulk tools beyond the registry import; the Supabase and Vercel plans are sized for this.
3. **System administrators are not named yet.** At least two are recommended: the database refuses to lock or demote the last administrator, and only a system administrator applies a registry import (M2c decision 26).
4. **Every account has its own email and phone** (M3 open question 10). Parents and children rarely share contact details, so Supabase Auth's unique email and phone rules stand; no shared phone is stored outside `auth.users`.

## 2026-12-14: M2b.0 build

Choices made while doing the M2b.0 prerequisite edits; open to correction by the product owner.

1. **Help sits directly before Profile in the navigation.** `NAV_ITEMS` order: home, news, events, chapter, resources, notifications, officerWorkspace, content, members, invitations, verification, helpdeskQueue, admin, helpdesk, profile, more. The sidebar groups items by their group, so Help shows in the account group.
2. **The phone More page gets an account section** (built by M2b.3, which owns `MorePage.tsx`). Today the More page renders only the main and workspace groups, so Help (account group) would never appear on phones. The alternative, moving Help to the main group, was not chosen because the account group is where members look for personal help and settings.
3. **Test helper:** `signInAsCustom` leaves a kind of row (roles or special assignments) as seeded when that option is omitted, and `roles: []` gives a subject with no roles; custom roles are stored as manual assignments.
4. **Seed tags:** the mock event seed carries the obligatory day as an optional `day` field on the seed spec. Only the three events named in the spec are tagged.

## 2026-12-14: Attendance sheet: mark the rest absent

Decided by the product owner (2026-12-14). Chapters take attendance on a paper list today, so the M2b attendance sheet gets a button "Mark everyone not yet marked as absent". An officer marks the people on the paper list and then fills every remaining row in one step. It applies to the whole sheet, including rows hidden by the name filter. It saves nothing until Save, and "Discard changes" undoes it. Excused absences are still set one by one.

## 2026-12-14: M2b review round 1

Open to correction by the product owner.

1. **M4 input: audit `fields` shape.** The mock writes `metadata.fields` of `event.updated` (and `setImage`) as a comma-joined string (for example `title,schedule`); `update_event` writes a JSON array. The M4 adapter and any audit consumer must expect an array.
2. **Attendance sheet eligibility** now applies one predicate to every source in the mock: the member exists, the user is active and the member type is active, senior or advisor (as `internal.event_eligible_attendees`). An empty sheet is not an attendance gap.

## 2026-12-14: M2b build

Choices the M2b builders made where the spec was silent or the code disagreed; open to correction by the product owner.

1. **Helpdesk notifications** that the spec left open: when a staff member reopens someone else's closed ticket, the requester is notified (`reopened`, linked to their ticket); when requesters close their own ticket, nobody is notified. The SQL follows the mock.
2. **Helpdesk limits** (5 open or answered tickets per person, 50 messages per ticket) live in the helpdesk domain rules and in SQL; in SQL, creating and reopening a ticket take a lock per requester, so two simultaneous requests cannot exceed the cap.
3. **Search:** the header search field is not shown on `/search`, which has its own form (two search landmarks would collide). The results pages fetch full lists and show five per group, so the "See all N" counts are exact.
4. **Workspace counts follow the policy, not the translation queue:** the National Coordinator's "documents needing review" is 1, because their document rights are national only; the administrator sees 2. Own drafts count toward "needs your attention".
5. **Attendance:** the sheet's parents filter gives 14 rows on the seeded ch-1 events; an event with an empty sheet is not an attendance gap; the attendance-gap card also requires the right to read the sheet.
6. **Database item names:** the obligatory-day pgTAP files are `88_event_days_tag.sql` and `88_event_days_read.sql` (the migration guard's pattern needs a suffix).
7. **Confirm dialogs no longer submit an enclosing form** (`ConfirmDialog` stops its submit event). Before this, confirming Publish in the post editor also ran Save. The product owner approved the fix (2026-12-14).
8. **SQL versus mock, left for the M4 adapter:** list RPCs return `{items, total}` with a default page of 50 (the mock returns all rows); request-id replay exists only in SQL; avatar URLs in person references come from storage paths in SQL; SQL reports all invalid fields in one error. None changes behaviour a screen relies on.

## 2026-12-14: M2c.0 build

Choices made while doing the M2c.0 prerequisite edits; open to correction by the product owner. The "2026-12-13: M2c" entry was checked against the spec's "Decisions this milestone records": all 28 numbered decisions match.

1. **Baseline constant:** `BASELINE_SCHEMA_VERSION = 7` lives in `apps/member/src/test/baselines.ts`, and `SCHEMA_VERSION` is 9 after M2c.0.
2. **No File or crypto polyfill:** `File.arrayBuffer()`, `File.text()` and `crypto.subtle.digest` work natively in the test environment, so `src/test/setup.ts` is unchanged.
3. **`labelKeys.syncResolutionAction`** takes an inline union of the six action codes, because no `SyncResolutionAction` type exists yet; M2c.4 swaps in the real type.
4. **Extra seeded texts reworded** for the registry import: the seeded notification "before the next sync?" and the mapping note "Created to resolve a registry exception." (no test pinned either).
5. **Translation schemas** moved to `domain/schemas/translations.ts`; the barrel that changes is `domain/schemas/index.ts`.
6. **Band-80 row in `docs/milestones/M3.md`** folds the slot and the pgTAP name into the Owner cell, because the band table has two columns.
7. **Guards:** the M2b links spec got a small redirect map for `/admin`, and `policy.test.ts` derives the sysadmin tab count from `ADMIN_TABS.length`. The `sync` tab for the Executive Director and the National Secretary appears only once edit (m) grants `integration.read`, so its pin is made there.

## 2026-12-14: M2c owner answers: import-waiting notification and volunteer translator

The product owner answered two more M2c questions on 2026-12-14. Both are built into [milestones/M2c.md](milestones/M2c.md) (decisions 29 and 30 there, Q15 and Q16); each entry is open to correction by the product owner. They extend the "2026-12-13: M2c Admin console" entry: decision 30 supersedes its wording that Translations is the sysadmin's alone (decisions 1 and 27: the guards widen by one more rule, and the Roles-only reading of 27 no longer holds for national translators).

1. **Import-waiting notification** (Q15: yes; decision 29). When a registry import has been checked and waits to be applied, every system administrator is notified. The rule: `validateImport` in the mock and `registry_import_validate` in SQL (M2c.9), when the validation succeeds, the import's previous status was `staging` (the first validation; a re-validation does not notify again) and the caller lacks `system.manage`, notify every active holder of `system.manage` except the caller. Category `system`, key `admin.notifications.importWaiting`, params `rows` and `exceptions` (counts only, never names or file content), a link to the import (entity type `sync_job`, entity id the import id), dedupe key `registry-import-waiting:<import id>`. A system administrator who validates notifies nobody. M3 did not have this notification, so M2c.9 adds it to `registry_import_validate` and M4 copies it from the mock and the migration.
2. **A volunteer translator and national-scope access to Translations** (Q16; decision 30). One bilingual volunteer is expected to do most translations. Administration > Translations opens for anyone who holds `translation.create` or `translation.review` at national scope (a national or system grant, including a `nationalOnly` grant and a special assignment at national scope); chapter-scope holders (chapter officers, the Chapter Chairman) still do not get it (Q9b stays). The volunteer receives `translation.create` as a national special assignment (allowlisted, at most 180 days, renewable) and sees Save only; a reviewer (the National Coordinator or another national `translation.review` holder, or a sysadmin) marks a language reviewed, with the four-eyes rule. `/admin` opens when the reader can open at least one admin tab. Today the national holders are the Executive Director, the National Representative, the National Secretary, the National Coordinator and the National Master Councilor (`translation.create` only). M2c.0 edit (n) builds this with two route-rule options (`atNational`, `anyRoute`).
3. **Import cadence:** not known yet; nothing changes.

## 2026-12-14: M2c review round 1

Choices made while fixing the first review; open to correction by the product owner.

1. **Mock identity key stays a non-cryptographic hash.** The mock identity key (`identityKey` in `domain/rules/registry.ts`) is a 64-bit mixer with a constant demo salt, because the mock is synchronous and WebCrypto HMAC is async. It is not safe against offline birth-date guessing, which is acceptable only because every mock record is fictional. The M3 and M4 contract requires the real key to be HMAC-SHA-256 with a server-side pepper held outside the database dump (never in source, never reachable from the browser), so a leaked table cannot be reversed by trying birth dates.
2. **Mock error order follows SQL:** `resolveException` checks `system.manage` for `map_position` before it reads the exception; `removeRole` reports `lastAdmin` ahead of the denial only for a `self_assignment` denial, otherwise after authorization passes. The `assign_chapter` second audit row is `sync.exception_resolved` keyed by the chapter code.

## 2026-12-15: M2c build

Choices the M2c builders and the orchestrator made where the spec was silent or the code disagreed; open to correction by the product owner.

1. **Who ended a role, and why,** is read from the `role.removed` audit entry rather than stored on the assignment, so the mock store and `SCHEMA_VERSION` did not change. M4 reads the same from the audit log, or from columns if M3 adds them later.
2. **The translation editor stays on the language it was opened on** after a save, so "Mark reviewed" acts on the language the person was working on. It opens first on a language whose text is missing.
3. **Chapters sort by English name, then id** (mock fix C6, as `chapter_list`). The members e2e spec now picks a chapter by name instead of by position.
4. **Two seeded special assignments were re-seeded** with allowlisted permissions, because the database would refuse the old ones (S17, following the allowlist rule of S10).
5. **The role matrix is a desktop view;** phones keep the "By role" and "By permission" lists, which carry the same facts.
6. **Deleting a mapping that is in use** offers to deactivate it instead (`DeleteMappingDialog`), because the database refuses the delete.
7. **Two keyboard fixes from the orchestrator's keyboard pass** (2026-12-15):
   - Closing the chapter edit form now returns focus to its Edit button. The form replaces a loading dialog, and the loader took the focus record with it, so focus fell to the page. `ResponsiveDialog` gained an optional `returnFocusTo`, used only when nothing but the page had focus as the dialog opened.
   - Below 768 px, tables hide their header row (cards and a "Sort by" select replace it), but its sort buttons and the select-all box were still in the Tab order, so keyboard focus went to invisible controls on every list. They now leave the Tab order on phones; screen readers still reach them. This is the shared `DataTable`, so the roster and the other lists benefit too.

**M4 inputs: the mock contract M2c changed.** M4 writes the Supabase adapter to this contract. Details are in [milestones/M2c.md](milestones/M2c.md), section "Mock fixes", whose rows are cited here.

- **Registry import** (`syncRepository`): `runDemoSync` is gone. The lifecycle is `getStatus`, `listJobs`, `getJob`, `createImport`, `stageRows` (at most 500 rows a call), `validateImport`, `applyImport(importId, planHash)`, `discardImport`, `listExceptions`, `resolveException`, `ignoreException` (R1 to R7). Each maps to the `registry_*` RPC named in its doc comment.
- **The apply gate** (decision 26): `applyImport`, and `resolveException` with `map_position`, need `system.manage` on top of `integration.manage`, checked before any read or write (M2c.9's band-80 migration). `validateImport` notifies the system administrators the first time a non-administrator checks an import (decision 29).
- **New methods:** `reapplyMappings(positionCode?)` (needs `role.mapping.manage` and `integration.manage`; returns `{changed}`) and `audit.exportEntries(query)` (national readers only, at most 5000 rows, writes `audit.exported`; the browser builds the CSV).
- **Role and special-assignment lists** return views with member names and chapters. `includeEnded` adds ended rows with who ended them and why (S5). Holders of `role.read` without roster access (the National Coordinator) see the Roles tab read only. The adapter needs a name source for them, because `get_member` needs `member.access.manage` and the directory lists only active, listed members.
- **Translations:** `listTasks` takes `limit` and `offset` and returns `{items, total}` (T1).
- **Audit shapes the screens read from both backends:** roles (S6) and special assignments (S15) use the target user id as the entity id, with the assignment id in the metadata; mappings (M6) put the position code and the role code in the parameters; translations (T5) use the source entity type and the raw id.
- **Differences kept on purpose**, listed in the spec under "Differences kept": chapter summaries for ordinary members, `Chapter.meeting` nullability, `memberCount` semantics, the approver not stored by the database, the audit history for managers (A8), audit search over summary keys only, a translation edit of a published announcement keeping its sign-off (T7), no link on the import-success notification, request-id idempotency, mock ids that are not UUIDs, the translation ledger, and the role and mapping `entity_id` changes.
- **M3 follow-ups for the M4 spec:** an approver column for special assignments, the audit history for managers, chapter images and field-level chapter updates, `Chapter.meeting` nullability, and the request id passed from the hook layer.

## 2026-12-21: M4 scoping and answers about members

Answers from the product owner (2026-12-20 and 2026-12-21); open to correction by the product owner.

1. **M4 is split into two milestones, each one PR.** **M4a** connects the member app to Supabase (all 16 repositories, GoTrue sign-in, error mapping, storage links, e2e on a local full Supabase stack) and needs no external account. **M4b** builds the edge functions and services (email, SMS codes, signup and invitation functions, ritual watermark, avatar resize, scheduled jobs, audit checkpoint) and stands up staging. M4b is built after M4a merges. Specs: [milestones/M4a.md](milestones/M4a.md) and [milestones/M4b.md](milestones/M4b.md).
2. **Free plans for now.** The owner has the Supabase Free and Vercel Hobby plans and uses them for staging. The Resend account and the DNS records for demolay.bg come later; there is no SMS provider, Sentry account or Turnstile yet. Every provider therefore sits behind an interface with a development sink, and switching to a real provider is configuration only. Which paid plans production needs (Free has no backups; Hobby is for non-commercial personal use) is an open question (M4b-Q1).
3. **Minors have their own contact details.** Almost all members aged 14 to 17 have their own phone and an email they read, so codes and emails go to the member, not to a parent (M3 open question 43, in part).
4. **Staging testers in January: the owner plus 2 to 5 people.** A Free-plan project without its own mail provider emails only its team, so the Resend account and DNS should be ready before the testers start; until then codes are read from the development inbox. Whether testers may use their own email address on staging is open (M4b-Q12).
5. **Emails and SMS go out in the member's own language.** Members get a message-language setting (`members.language`, `bg` or `en`, default `bg`), set from the interface language at signup and changed on the profile. M4a adds it (M4a decision 42); M4b's senders read it. An invitation email, sent before the member exists, is bilingual.
6. **Production plans are decided closer to launch** (M4b-Q1). M4b builds and runs on the free plans; the question comes back before M6.
7. **Staging testers use fictional accounts only** (M4b-Q12), as the brief's "real member data only in production" asks. Their codes come from the development inbox, which the owner relays.
8. **Resend and a sending subdomain are set up by the owner in early January** (M4b-Q7), with a step-by-step checklist. On staging, real mail then goes only to the addresses on the staging allowlist, which is the owner's own address (audit checkpoint, alerts, the gate's delivery check).
9. **The SMS provider is chosen later** (M4b-Q2). M4b builds a Twilio adapter, and SMS codes stay in the development inbox until a provider and its data-processing agreement are in place.

## 2026-12-21: M4a Supabase repositories

Recorded before the M4a build; each entry is open to correction by the product owner. The reasoning, the alignment table and the owner questions (Q1 to Q15, each with its default) are in [milestones/M4a.md](milestones/M4a.md) ("Decisions this milestone records", "Mock and contract alignment", "Questions for the product owner"). Entries 14, 17, 18, 21, 24, 38 and 43 already include what the M4a.0 spike found (section "Verified facts").

1. **The data source is `supabase`.** `VITE_DATA_SOURCE` is `mock` (default, demo) or `supabase`; the FastAPI-shaped `data/api` layer is deleted. A supabase build rejects demo mode.
2. **SQL is the source of truth for security, the mock for screen behaviour.** Where they differ, the alignment table says which moves; the mock is aligned in the same milestone.
3. **Sign in by email.** GoTrue signs in with the email address; `members.username` (a generated handle) is never a login and no username-to-email function exists (M3 question 10, "login by email only"). The login form says "Email address" in supabase builds and "Username" in demo builds.
4. **The session is assembled from GoTrue, `my_subject`, `get_me` and the member's own role rows.** JWT claims are hints and are never read for access decisions.
5. **Session storage:** "remember me" keeps the session in `localStorage`, otherwise in `sessionStorage`; supabase-js refreshes the token (15 minutes); a refresh the hook refuses ends the session with a notice. No separate inactivity timeout (question Q6).
6. **Refusals:** the access-token hook refusals map to `ForbiddenError('account_pending' | 'account_suspended' | 'account_expelled')` after a correct password; `account_missing` is the generic invalid credentials; a live token of a locked account gets `account_inactive` and the session ends.
7. **Rate limits:** GoTrue 429 is `RateLimitedError`; the SQL rate limits are `PT409` with a message key (not `PT429`; the M3 accounts sentence "rate-limit errors map to PT429" is corrected here) and stay `ConflictError` with that key.
8. **Request ids come from the hook layer.** Each mutation runs inside `idempotent(...)`; the adapter reads the ambient id first thing, passes it as the last parameter `p_request_id` (first for `notification_broadcast`), derives further ids for a second audited call, and retries once on a network failure with the same id.
9. **The `setStatus` rank rule follows SQL:** only `system.manage` skips it, and only `system.manage` moves a member out of `expelled`; no status change goes into or out of `pending`. This changes M2a decision 6 ("only national scope can") to system administrators only (question Q9).
10. **Lists:** where the interface returns an array the adapter loops pages until `total` (cap 1000 items, 500 for posts and tickets) with explicit page sizes; `{ items, total }` is unwrapped; `listManaged` keeps the mock's managed-post rule through a shared predicate.
11. **Field errors:** `supabase/errors.ts` `fieldErrors(details, message)` turns markers (`invalid`, `required`) into `validation.<marker>` keys, `{count}` objects into `message|{"count":n}`, and `{"field":"x"}` into `{x: message}`; the app's `ValidationError` always carries i18n keys.
12. **Contract checking:** every RPC result is parsed against its strict zod contract in `supabase/contracts` in development, tests and e2e builds (a mismatch is `console.error`, so e2e fails); production builds skip it. The app imports contracts and `errors.ts` through the `@db/*` alias.
13. **Signed URLs:** images are read through signed URLs minted per path with the caller's session, in batches with a 10-minute expiry, cached in memory for at most 8 minutes under a key that includes the user id, cleared on sign-out, on session events and on a user change, never stored; a path the caller may not sign is shown as initials or a placeholder, never as an error. Parents and members of other chapters may therefore see initials where SQL shows a path (the `avatars` read policy is narrower than `person_ref`).
14. **Content Security Policy:** production `img-src` gains `https://*.supabase.co`; the e2e preview alone adds the local origin (`E2E_SUPABASE_ORIGIN`, loopback only) to `connect-src` and `img-src` and keeps `upgrade-insecure-requests`, which Chromium does not apply to loopback (V9).
15. **Uploads happen in the browser** to the private buckets before the RPC, with the original file (no resize until M4b). Post attachments stay metadata only (no bucket exists); a real attachment upload is a later milestone.
16. **Functions are a boundary.** M4a defines the contracts of `signup`, `resource-download` and `invitation-email`; the app calls them only when `VITE_FUNCTIONS_ENABLED=true`, otherwise it shows a bilingual "not connected yet" state; e2e installs test-side fakes that call the real RPCs with the local service key; M4b implements the functions and removes the fakes.
17. **Password reset uses a 6-digit code from GoTrue's recovery email** (V17: it works with both flow types; the client uses `flowType: 'pkce'`), not a link, so the existing three-step screen survives; the interim template (`supabase/templates/recovery.html`) is bilingual because GoTrue's built-in templates cannot know the member's language; M4b's `send-email` hook replaces it with one language per member.
18. **Phone change** uses GoTrue (`updateUser({ phone })`, `verifyOtp({ type: 'phone_change' })`); the ticket has no code; the SMS code lifetime is 30 minutes on the hosted project (M4b sets it; the local CLI 3.7 has no setting and its GoTrue keeps 6000 s, V7); the database trigger copies the confirmed phone, with its `+` (decision 43), and audits it. Email change is not exposed in v1 (question Q5).
19. **The stack runs on the real clock.** Seeded "upcoming" events (2026-06-01) are past; specs create their own future data.
20. **Mock e2e and stack e2e are separate suites.** The 290-test mock suite and its config are untouched; `e2e-db` has its own config, a desktop project for every spec and a mobile project for specs tagged `@mobile`.
21. **Local stacks:** full stacks use slots 9 and 10 by default, slot 11 only in the measured three-builder variant (the CI job uses slot 1); at most two at once by default (three only if V1/V19 measure under 1 GB idle per stack); ports `5000 + slot` for the preview; heavy checks capped at `VITEST_MAX_WORKERS=3` and `--workers=2` (the root `test:e2e` script now passes `--workers` through). Measured in M4a.0: a full stack is six containers, about 0.4 GB in the Docker VM idle or after use, first start 52 s, reset 28 s; one member build peaks at about 0.8 GB on the host. Two builders per stage stay the default.
22. **Test credentials:** `stack-prepare` sets one local-only password on every fixture persona through the GoTrue admin API (no seed change, no migration); it refuses a non-local URL; the file is public by design.
23. **Generated database types** are committed (`supabase/generated/database.types.ts`) and checked in CI by `db:types:check`; RPC arguments are therefore typed, results are validated by contracts.
24. **One database item with three rules:** the ritual upload rule moves into SQL, the message language is added, and the contact trigger keeps the `+` of phones from GoTrue (all band 91, M4a.2; the third found by the M4a.0 spike). No other schema change.
25. **Downloads:** the browser never calls `request_resource_download`; the `resource-download` function does, so SQL authorizes and counts and the function serves the bytes. Without the function the download is "not connected yet" and no counter moves.
26. **Signup and invitations:** signup goes through the `signup` function; the mock keeps simulated codes for demo mode; an invitation's link and token are shown once on create or resend; staff "send again" replaces "copy link"; the invitee types their own names.
27. **Preview and signup trust the invitation row only** (logic bugs 1 and 8): no prefill of personal data from the server.
28. **Onboarding insights** follow SQL's k = 5 suppression with null counts in the type, the mock and the panel (logic bug 7).
29. **Messaging stays disabled in the adapter** (`ForbiddenError('messaging_disabled')`, empty list); there is no `FeatureUnavailableError`.
30. **Audit history for managers is not reproduced:** `audit_for_entity` and `audit_for_member` return `[]` to non-auditors, so the M2a member drawer shows no history there in supabase builds (the mock keeps it for demo; question Q8).
31. **Names for role readers** come from a direct select on `members` (policy `members_select_staff`); an unreadable name is "Member"; special assignments show no approver after a reload (SQL stores none).
32. **Chapters:** `meeting` may be null; `memberCount` is active members; `chapter_summaries` is for `chapter.directory.read` holders only (others use `chapter_get`).
33. **Visibility parity** is proved at adapter level for every signable fixture persona against SQL's own lists, with SQL winning; `canViewAnnouncement` becomes status independent for non-published posts.
34. **`last_login_at` is not written** by anything (M3 question 8, default): screens show "Not recorded".
35. **No sign-in audit rows in v1** (GoTrue keeps its own auth log): the mock's `auth.*` rows are demo-only (M3 question 12 and the mock lockout likewise).
36. **Integration tests** (real adapter, real stack) are excluded from `npm test` and run by `npm run test:integration`, locally per slot and in the `e2e-supabase` CI job.
37. **Upload cap.** The effective cap of an upload is `min(bucket limit, project limit)`. The `resources` bucket allows 500 MiB, but `supabase/config.jsonc` sets the global Storage limit to 50 MiB (also the Free plan's cap), so the adapter's constant for `resources` is 50 MiB (`effectiveUploadLimit`), the client check and the Storage 413 both give the bilingual "file too large (at most 50 MB)" message, and the 500 MiB path is unit-tested only. The global limit is not raised (it depends on the owner's plan choice, question Q15); the other buckets' limits (2 and 3 MiB) are below it.
38. **Signup creates the GoTrue user from the stored bcrypt hash.** The `signup` function never receives or remembers the plaintext password: it reads `signup_drafts.password_hash` as `service_role` and creates the user with `auth.admin.createUser({ …, password_hash })` (V16). The `invitation-email` function takes `{ invitationId, token }`, verifies the token against the stored hash and the caller's right to invite, and builds the link itself from an allow-listed origin, so it cannot be used to mail an arbitrary URL.
39. **Invitation tokens are removed from the address bar** after the preview loads, never used in a query key, and the `/invite/*` route sends `Referrer-Policy: no-referrer`.
40. **Request-id derivation is synchronous** (a pure-TypeScript SHA-256, UUIDv5-style bits) so it works in jsdom and on non-secure origins and can be read before the first `await`.
41. **Who creates events, broadcasts and verifies.** Specs use the personas that hold the permission (events: `u-advisor`, `u-s01`, `x-adult-member`; chapter broadcast: `u-advisor`, `u-s01`; verification and pre-approval: national roles and `u-admin`), and use `u-officer` (Chapter Secretary) as the refusal case; no chapter role holds `account.verify`.
42. **Message language** (owner, 2026-12-21: emails and SMS codes go out in the member's language). `members.language` (`bg`|`en`, default `bg`) is set from the interface language when a signup starts and changed by the member on the profile ("Language for emails and text messages"), separate from the per-browser interface language. `get_me` returns it and `update_own_profile` accepts it; a change is not audited. M4b's senders read it; an invitation email, sent before a member exists, is bilingual.
43. **Phones keep their `+`.** GoTrue stores phone numbers as digits without `+`; SQL stores E.164 with `+`. `internal.sync_member_contact` adds the `+` before it compares and stores (M4a.2), so the same number in the two forms is never a change, and the app shows phones from `get_me` only.

## 2026-12-21: M4a.0 build

Choices made while doing the M4a.0 spike and prerequisite edits; open to correction by the product owner.

1. **Local keys:** the stack harness uses the publishable and secret keys (`sb_publishable_…`, `sb_secret_…`), which hosted projects issue, rather than the legacy JWT keys; both work locally.
2. **Phones keep their `+`** (decision 43): the spike showed that GoTrue stores phones without `+`, which would have mixed two formats in `member_private` and written false "phone changed" audit rows after a signup. M4a.2 gets this third database rule.
3. **The e2e worker cap now applies:** the root `test:e2e` script ends in `--`, so `npm run test:e2e -- --workers=2` reaches Playwright (npm used to drop the flag with a warning). The new root scripts `test:e2e:db` and `test:integration` do the same.
4. **The lockfile is written with npm 12**, which keeps the `libc` fields that Dependabot writes (npm 11.4 removed them) and corrects a stale range of the `supabase` CLI to the pinned `3.7.0`.
5. **A second rate-limit message:** `common.errors.tooManyRequests` (bg and en) for limits that are not sign-in attempts (SMS codes, resends); `RateLimitedError` takes an optional message key.
6. **No raw database text in errors:** `mapSqlError` passes a message on only when it is an i18n key, so a `23505` or `23514` no longer carries Postgres text into the app's errors. `fieldErrors` follows decision 11.
7. **Audit lists display as lists:** metadata arrays (`fields`, `filterKeys`) are shown as "phone, bio" in the audit drawer, as the comma-joined strings looked before.
8. **Content Security Policy:** `upgrade-insecure-requests` stays in the e2e preview (decision 14). The `/invite/*` no-referrer block comes after the catch-all; M4b confirms the served header on staging.
9. **The SMS code lifetime** cannot be set for the local stack (CLI 3.7 has no key); the hosted project gets 30 minutes in M4b (decision 18).
10. **Invitation email requests are strict:** a request that carries a `link` (or any unknown key) is refused, not silently ignored.

## 2026-12-22: Owner decisions for launch (M2d–M2g)

Decisions made by `gio-atp`, co-owner of the GitHub organisation `DeMolayBG`, in chat on 2026-12-22, and accepted by the **product owner, `kOkO34344`**, with the merge of #55. Where this entry credits an answer or an action to "the owner", it means `gio-atp`. They are built into the four specs `docs/milestones/M2d.md` (people registry and first sign-in, band 93), `M2e.md` (officers and minutes, band 94), `M2f.md` (dues and receipts, band 95) and `M2g.md` (analytics, uploads, parents, band 96); open to correction by the product owner. The four run in that order, each after the previous merged, all on database slot 8. Counsel's first indication on the legal documents is positive; the work proceeds as planned and any change comes back from counsel through the owner. No personal data is recorded here or in the specs: real data exists only in production, and the specs use fictional data only (DeM IDs 990001 to 990999, `@example.test`, phones `+359 000 000 xxx`).

**Earlier decisions these specs reverse or narrow** (DECISIONS is append only; the lines below are not rewritten, line numbers as of this entry):

1. **Registry and sign-in (M2d).**
   - Line 10, "Project brief": minimum age 14 becomes **12** (date of birth stays mandatory; public copy reads 12 to 21); "the move to senior at 21 is actioned by a human" becomes **automatic**, by a scheduled job.
   - Line 84: photo consent is no longer a separate free choice: **one consent box** covers privacy, terms, data protection and photos. A member can still withdraw the photo consent later.
   - Line 85: nobody under 14 becomes nobody under 12; an "active" claimant aged 21 or more becomes a senior by rule.
   - Line 86: for a minor, the **child enters the parent's email** and the parent is invited; entering the child's DeM ID stays only for a parent who self-signs-up.
   - Line 87: a claim from a wave link is matched to the pre-loaded record; self-signup keeps the human comparison.
   - Lines 105 to 107: the first age band becomes 12–17 (`12_17`); four enrichment questions and an optional social-media field are added; the first sign-in goes through `/welcome` and then the questionnaire.
   - M2a decision 12 (line 158): unchanged in mechanism; every claimant now has the photo consent row from the single box.
   - M3 decision 23 (line 188): `MIN_AGE` 12 and the band `12_17`.
   - M3 decision 18 (line 183): superseded for the new people registry, which stores names, contacts, address and birth date; `registry_people` and `/admin/sync` are unchanged.
   - M2c decision 5 (line 260): reversed for the people registry only (the import script); kept for the browser import at `/admin/sync`. M2c decision 21 (line 276): unchanged for `/admin/sync`.
2. **Officers and minutes (M2e).**
   - Line 14: role assignment belongs to system administrators alone is reversed **for the office roles**: the Master Councilor, the Chairman and the Scribe record offices; generic `role.assign` stays with system administrators. The National Master Councillor and the Chairman are recorded **by a system administrator only**.
   - Line 64 (audit log and time-boxed permissions) stands; its reason no longer covers every role change.
   - Line 67: a registry position yields one role; offices recorded in the app are a second source.
   - M2c decision 11 (line 266): an office-sourced role cannot be ended by hand either. M2c decision 27 (line 282) and M2b decision 15 (line 241) stand.
3. **Dues (M2f).**
   - Line 60: "active members, seniors and advisors also pay their own dues" becomes **only active members owe dues** (from January 2027). Seniors keep `payment.pay` only for their old debts; advisors pay elsewhere (eScribe).
   - `BRIEF.md` line 88 (annual invoicing) becomes monthly, quarterly or yearly; `BRIEF.md` line 141 and `ROADMAP.md` line 134 (amounts owed by the owner with the Treasurer) are answered with a placeholder; `ROADMAP.md` lines 89 and 93 (dues in Phase 2) move dues tracking, oversight, receipts and old debts into Phase 1. Those two imported files are not edited.
4. **Analytics, library, parents (M2g).**
   - M3 decision 28 (line 193, the download counter) is unchanged.
   - `docs/milestones/M3.md` line 3156 (accept svg and zip): member submissions refuse them; staff keep them.
   - M2a decision 12 (line 158): library images and videos add a per-upload consent tick.
   - Line 120 (photos shrunk in the browser): the browser re-encode stays and a server pass becomes the guarantee, and videos lose their location too.
   - M3 decision 12 (line 177), "the hook performs no writes": still true; sign-ins are recorded by an edge function.
   - Line 62 (document upload is chapter-level and staff-held, `resource.upload`): a new `resource.submit` lets any verified account submit, always pending; staff keep creating active items directly; parents submit only into the parents section.

**New decisions, not in any earlier entry:**

5. **Waves and sign-up.** The owner imports everything he has, nothing left out, with restricted data kept in a restricted table. People are invited in waves (1 to 3: advisors and admins first, then Master Councilors, then actives and seniors), **sent by a system administrator only**. The sign-up link lasts **30 days**. Chapter leaders (Chairman, Master Councilor, Scribe) **can see the unsigned people of their own chapter with their phone numbers**, so they can call them. People with no email are listed; an admin adds the email and the link is sent.
6. **Minors.** Minimum age 12. A minor enters a parent's email at sign-in; the parent gets an email to create an account; an admin reviews both. One consent box at account creation covers all terms.
7. **Restricted data** is read by the system administrator, the Executive Officer and the National Representative. The Executive Officer's role code stays `exec_director`; its title is **"Executive Officer (EO)"** in English and **"Изпълнителен директор (EO)"** in Bulgarian (the key `roles.exec_director.name`, its description, the demo texts, the README and the position seed title change).
8. **One chapter per person.** Dual membership is dropped everywhere; the primary chapter wins. The export's second-chapter column is kept only as text in the restricted data.
9. **Senior at 21.** The job changes the member type only and never ends an office; an officer keeps his office to the end of the term. The member gets an **email in Bulgarian and English**: congratulation, good luck, and a call to become an advisor.
10. **Officers.** The Chapter Chairman, the Master Councilor and the Scribe change officers; terms are one year, for every chapter and for the National Master Councillor. The Organist is an office. "National Secretary" stays. If there is no Scribe, the Master, Senior or Junior Councilor may draft the minutes. **Every member of the chapter reads the approved minutes and the ballot details**, rejected candidates' names included (flagged for counsel). A Treasurer **may be under 18** if supervised by an advisor (a deviation from DI 317.4).
11. **Dues.** They start in **January 2027**: monthly, quarterly or yearly; **placeholder 8 EUR a month** (24 a quarter, 96 a year, no discount), to be confirmed; due on the 1st; paid by Stripe (later) or by bank transfer to the Foundation's account (IBAN BG88 UNCR 7000 1525 2181 44, UniCredit Bulbank, the Foundation's published donation account). Overpaying and paying ahead are allowed (the excess is credit). Suspended members get no new charges. A person stops owing at 21, even in office. Bank transfers are recorded by a system administrator, the National Treasurer, or a chapter Treasurer for his own chapter. The National Treasurer, the Executive Officer, the National Representative, the National Secretary and system administrators oversee dues collected and to be collected. Accounting records are kept **10 years**.
12. **Old debts** are shown with their **actual numbers** in a separate column or view and are kept apart from the tracking that starts in January 2027. They are derived from the ledger, and the **owner confirms the derived totals before they are applied**.
13. **Receipts.** Every payment gets a **numbered receipt** (printable page or PDF, Bulgarian and English) from the Foundation, meeting the Accountancy Act, art. 7: issuer with company number, number, date, payer, amount in EUR, purpose, period, payment method; sequential numbering. It is **not a VAT invoice**; the Foundation is not VAT-registered, which the accountant confirms.
14. **Analytics.** Sign-ins, features, per-user, chapter and city views, with the **full IP address and approximate city for every user, minors included, no truncation and no small-group suppression**. Shown to the system administrators and the admins (the Executive Officer, the National Representative and the National Secretary); raw rows 12 months, totals kept. The city lookup is a **self-hosted DB-IP file**. Flagged for counsel.
15. **Uploads and approval.** Members upload into events, forms and a digital library section; the **Chairman approves the chapter's items, a system administrator approves any item and every national or parents' item**. Approvers get an email and a notification for each pending upload and **cannot switch it off**. Limits follow the **Free Supabase plan** until the owner confirms another and are configuration. **EXIF and GPS are stripped from images and the location from videos** (in place, without transcoding; a video that cannot be proven clean is refused).
16. **Parents.** Parents upload into a parents section and post ideas, requests and proposals to a **parents feed**; an admin approves each post before it shows; **everyone signed in reads it**.
17. **Who imports.** `gio-atp` runs the real import himself from his own Mac, once the product owner has given him access to the production Supabase project; the other system administrator never handles real data. The product owner creates the Supabase project and decides who gets access to it. The "Contact DeMolay abroad" page stays a placeholder.
18. **Role tips at first sign-in (M2g.10).** After `/welcome` and the questionnaire, each person sees a short card tour of the core features for their member type and the roles they hold (at most 7 cards). It is replayable from the profile, and a role given later shows only its own cards. The seen state is stored server-side, never on the device. Added by the owner after the first draft. The owner confirmed cards, the same cards for seniors and advisors without the dues card, and the cap of 7 (M2g Q16 to Q18).
19. **Second round of owner answers (2026-12-22).** Recorded in each spec as "Answered (owner, 2026-12-22)" and summarised in the handoff, section "Second round of answers". The changes: M2d Q14 (enrichment: free text, 50 to 500 characters, no suggestions) and Q16 (belief and sponsors mandatory for new applicants later); M2e.5 chapter-detail questions for the Chairman; M2f Q5 (paying ahead capped at the 21st-birthday month, which is owed), Q9 (the parent stays the payer after 18), Q17 (leva before 2026), Q19 (sysadmins change the rates), and the monthly reminder for Q18 and Q21; M2g Q6 (the "DeMolay around the world" page) and Q15 (replies later, with comments); M2g.10's add-to-home-screen card.

## 2026-12-22: M4a, after the review of the whole milestone (Claude, open to correction by the product owner)

1. **Correction to M4a decision 42 (message language).** It says that a language change is not audited. It is: `update_own_profile` writes `member.profile_updated` with the field name `language` and no value, the same row as for a changed "About me", because `public.members` is a guarded table. The code stays as it is.
2. **A locked account is signed out for real.** When the server refuses a request because the account was locked or the session ended, the app also deletes the session stored in the browser. Before, only the screen changed, and a reload showed the member area again until the token expired (up to an hour); the database refused its requests all along.
3. **A parent's page reads only the names of the linked children.** Opening a parent no longer loads each child's full record, which sent private data of minors to the browser and wrote a "private data viewed" audit row for a view that did not happen.
4. **A reset code survives a refused password.** The code from the email works once. When the code is right but the new password is refused, the app keeps the opened reset session in memory (never in browser storage), so the person can try another password without asking for a new email. Reloading the page drops it.
5. **A new post is stored once.** When the text of a new post is saved but its photos fail to upload, saving again completes the same draft. Before, it made a second one.
6. **The database browser tests build into their own folder** (`dist-db-<slot>`), with their own results and report folders, so they can run beside the demo browser tests in one checkout.

## 2026-12-22: M2h scope (communication and help) (Claude, open to correction by the product owner)

The owner (`gio-atp`) added a fifth milestone after M2g. The spec is `docs/milestones/M2h.md` (band 97, `portBase` 5810, `SCHEMA_VERSION` 18). Every entry below is **open to correction by the product owner**; the numbers are those of the spec's "Decisions" list.

**Earlier decisions this entry reverses or narrows:**

- `docs/ROADMAP.md` Phase 3 ("Media and messaging", "Why last", and the gate "a named moderation owner per chapter, a retention window agreed"): messaging is brought forward. The moderation owner is the chapter Chairman, with the system administrators as backstop and as reviewers of every report; the retention window is 48 months. The ROADMAP file is not edited.
- M2g Q15 and the M2g lines that said comments and replies are not in M2g: comments on feed posts and on parents' posts are built in M2h.
- M2d Q16 ("a later item"): the application form is M2h.4 and M2h.10.
- M2d `person_records.source` gains `application`; the notification category list of `20260101000090_notify.sql` gains `chat`; M2g's `app.usage_features` gains the new route ids.

**New decisions:**

1. **Private one-to-one messages, including between an adult and a member under 18.** The owner decided this is allowed (EU law permits it). Safeguards: a Report button in every conversation; a report notifies the system administrators (in-app and an e-mail they cannot switch off); a system administrator reads a private conversation **only after it has been reported**, through one function that writes one audit row per read and works for 30 days after the report closes; blocking is allowed; a first-use notice; parents have no access to their child's messages unless the owner later decides. Plain text and links; no attachments. Flagged for counsel.
2. **Group chats:** one per chapter (members, advisors, the Chairman; membership derived from the registry; parents excluded) and one national group. The Chairman (own chapter) and the system administrators (every group; the national group alone) hide messages and mute members, each audited.
3. **Retention: 48 months** for messages, comments and closed reports, purged daily in batches; a conversation with an open report keeps its messages until the report closes.
4. **Who may start a one-to-one chat:** the same chapter; any advisor or office holder; an advisor or office holder to anyone; a parent only to the advisors of the child's chapter. One generic refusal that never reveals a block. A default, open to change.
5. **Delivery by polling**, not Realtime; **messages are never e-mailed**; notifications carry no text and no name.
6. **Comments:** flat, plain text, no reactions; every signed-in member and parent comments where they can read the post; the post's approvers (and the system administrators) hide comments.
7. **Help center:** a bilingual FAQ on `/helpdesk` above "raise a ticket", managed by system administrators, seeded with ten questions from the owner's launch-texts draft; the support address is the setting `support_email`.
8. **Application form for new members:** public (no account), protected by server-side rate limits, a per-chapter cap, a honeypot and a minimum fill time. The belief answer and the sponsors' names are mandatory. They are special-category data: held in a restricted application table, copied into `person_restricted` at initiation, and flagged for counsel. The chapter Chairman reviews and sees the sponsors and that the belief answer was given, not its text. The ballot is linked to approved M2e minutes by SQL, which reads the result from the minutes. Initiation creates the person with no DeM ID (it arrives later from DI) and scrubs the application. Applications that do not lead to membership are purged at 12 months.
9. **Calendar import:** a local-file script (CSV, dry run first, report outside the repository), chapters matched exactly and never guessed, unknown names listed, whole-day events when no time is given, events published without notifications, idempotent by an import key.

**Open questions (each with its default in the spec):** attachments in messages (none); parents reading their child's messages (no); message search (none); e-mail notice of new messages (in-app only, digest off); who may start a chat (the rule above); threaded comments (no); reactions (none); who sends the claim link to an initiated person (a system administrator); Realtime (polling); counsel on the application's special-category data and on adult-to-minor messaging; `.xlsx` for the calendar (CSV only); posting rights in the national group (everyone).

## 2026-12-22: M2i scope (launch content and open calendar) (Claude, open to correction by the product owner)

The owner (`gio-atp`) added a milestone between M2d and M2e. The spec is `docs/milestones/M2i.md` (band 98, `portBase` 5910, `SCHEMA_VERSION` 12, built right after M2d; band 98 applies last on a fresh reset, so M2e to M2h never replace `update_event`, `cancel_event` or `internal.event_json`). Every entry below is **open to correction by the product owner**. The owner's decisions of the day:

**A. Open events.** Active members, advisors and officers of a chapter add events to their own chapter's calendar through the new permission `event.add`; the event is published at once and nobody approves it. Parents and inactive members (seniors without an active status) cannot add events. The chapter's Master Councillor, Chairman and Secretary receive an in-app notification (ids only, no title, no name) so that they can go and check. The creator edits and cancels their own event; managers keep their present rights. Guards: 5 events an hour and 15 a day per member, 100 upcoming member events per chapter, a date window, plain text, no image, an audit entry, the creator's name hidden from everyone but the creator and managers. A report path for events does not exist yet (M2h reports cover conversations); the event id travels in the audit and notification so one can link to it later.

**B. Placeholder events.** Imported placeholders (for example "Среща с X", marker «[ЗА ПОПЪЛВАНЕ]») carry `events.needs_details`. When the Master Councillor, Secretary or Chairman of the chapter signs in, a **home-page card** asks them to complete the chapter's placeholders. The first save wins by an optimistic revision check; the second editor is told it was already filled (time only, no name). Reason for a card over M2e's gap step: M2e is built after M2i and a dependency would invert the order; a query over the flag keeps no state per person; M2e.5 may show the same query as a gap. M2h.5 is amended only to set the flag from the marker; its national handling («Национално», «Всички обители») is unchanged.

**C. Legal documents in the app.** The privacy notice, terms of use, youth-protection and messaging policy, photo consent and parent consent are public pages in Bulgarian and English from versioned markdown files, rendered by a parser that emits no HTML. The Bulgarian text is binding. Consent uses **separate tick boxes** in signup, M2d's welcome step and re-acceptance: terms of use, and privacy notice with data protection, are required; photo consent is optional and separate; each is recorded with its own version. This replaces M2d's single box. A version bump makes every account accept again at its next load of the app; a child under 14 waits for the linked parent. The privacy contact is configuration (`VITE_LEGAL_PRIVACY_CONTACT`), not text and not in the repository; the youth-protection contact is not named and defaults to the same mailbox. A reported private conversation is read by system administrators only, and the Chairman moderates chapter group chats only; the youth-protection text says so. The final texts are copied in by the orchestrator once the placeholders are filled; M2d.0 (k) and M2d Q6 are superseded.

**D. Feed.** Seniors and parents can post on the feed through `post.create`, `post.update` and `post.submit` at chapter scope. The approval rules stay: posts are submitted for approval, the Chairman and national approvers approve, only `post.publish` holders publish.

**Open questions (defaults in the spec):** parents and seniors adding events (no, as decided); national events by members (no); Secretary editing any event (no); who fills national placeholders (system administrators, the Executive Officer, the National Secretary); a database lock for stale consents (no, app gate); a fourth consent kind for data protection or separate youth-policy row (no; counsel); launch version label (2027-01); counsel on the boxes and the parent's renewal; past placeholders; abusive member events; where the privacy contact lives; the youth-protection contact; which feed parents post on; active members and advisors posting; whether approved posts by seniors and parents reach members under 18 (yes).

## 2026-12-22: M2i amendments (product owner)

- **Feed posting (M2i Q15 answered yes):** active members and advisors, as well as seniors and parents, may create and submit feed posts for their own chapter. Every such post goes through the existing submit-for-approval path; publishing stays with the existing publishers.
- **Youth-protection contact (M2i Q12 answered):** for now the same sysadmin mailbox as the privacy contact, set through deployment configuration and never written in the repository.
