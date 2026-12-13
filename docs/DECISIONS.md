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
