# Progress

The living tracker for taking My DeMolay Bulgaria to production. **Read this first in every session.**

It is updated:
- at the start and end of every working session
- after each workflow phase (build, integrate, review, fix)
- when a PR opens or merges
- whenever a blocker changes

Newest entries go at the top of the session log.

Where this file lives:
- The current copy is on branch **`docs/progress-tracker`** (its own PR), so milestones running in parallel never conflict on it.
- Milestone branches do not edit it.
- The owner merges the tracker PR whenever convenient. Until then, `main` may show an older copy.

Working rules (agreed 2026-11-30):
- **One PR per milestone.** Nobody pushes to `main`, and the product owner approves every merge.
- **Every subagent and workflow agent runs on Sonnet 5.6** (owner, 2026-12-22; 5.5 before).
- Decisions go in [DECISIONS.md](DECISIONS.md) (append only). Each milestone's spec goes in `docs/milestones/M#.md`.

---

## Status

| | |
|---|---|
| Last updated | 2026-12-24 (**M2d, M2i and M2f merged** by `gio-atp`; **production is live since 2026-12-23**; M4b code is complete on `main` with [#73](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/73); **the staging scripts are ready**, [#95](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/95)) |
| Current milestones | **M4b** (`kOkO34344`): code on `main`, staging not set up yet. **M2g** ([#93](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/93)) and **M2h** ([#94](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/94)), by `gio-atp`: **neither is finished**; M2h was merged by accident, M2g is not to be merged yet; this side repaired failing checks on both (2026-12-24). M2e and M2j follow, by `gio-atp` |
| Branches | `feature/staging-first-run` (worktree `.claude/worktrees/staging`). `milestone/M2g-usage-library` and `milestone/M2h-communication` belong to `gio-atp`; this side pushes only the check fixes to them. The tracker is on `docs/progress-tracker` in the main checkout |
| Launch target | **Phase 1 (M6) in February 2027** (owner, 2026-12-13); 50 to 150 users in year one. M4b staging, M2e, M2g, M2h, M2j, M5 and M6 remain; the owed external items below are the main schedule risk |
| In flight | [#93](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/93) (M2g) and [#94](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/94) (M2h) |
| Next | (0) The owner decides how to undo the accidental M2h merge ([#96](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/96), see the session log). (1) The owner fills in `.env.staging.local` (Supabase token, database password, Vercel address, mailbox for alerts), then Claude runs the staging steps up to the gate; the Vercel settings and the GitHub `staging` environment are the owner's. (2) `gio-atp` finishes M2g and M2h; the two branches conflict in 27 files, so the second one needs a careful merge of `main`. (3) Remove the merged M4b worktrees and `m4b/*` branches. (4) Owed before testers and launch: an SMS provider and DPA (only if phone codes are wanted), privacy texts, named sysadmins, the production plans |

## Architecture (decided 2026-11-30)

```
/ (npm workspaces)
├── apps/member     existing Vite SPA → my.demolay.bg (noindex, PWA)
├── apps/web        Next.js App Router public site, /bg + /en → demolay.bg (indexed)
├── packages/domain pure TS types, zod schemas, rules, auth policy (extracted when a 2nd consumer appears)
├── packages/brand  Tailwind tokens, fonts, logos per DESIGN-SYSTEM.md
└── supabase/       migrations, RLS, pgTAP tests, edge functions, fictional seed (dev/staging only)
```

- **Backend:** Supabase in Frankfurt.
  - RLS on every table.
  - Grants are generated from `src/auth/roles.ts` and `memberTypes.ts`, and enforced by SQL `can()`.
  - State changes are SECURITY DEFINER RPCs that write the audit log in the same transaction.
- **Services:** Resend for email, an SMS provider for phone codes, Stripe in Phase 2, Bunny in Phase 3.
- **Member app:** gets a new `createSupabaseRepositories()` behind the existing 15 repository interfaces.

## Milestones

| # | Milestone | Depends on | Status | PR |
|---|---|---|---|---|
| M0 | Finish feed editor branch: fix 3 failing tests, content e2e spec, commit, PR | — | **Merged** 2026-11-30 | [#5](https://github.com/kOkO34344/my-demolay-bulgaria/pull/5) |
| M1 | Foundation: monorepo, CI, branch protection, CSP/HSTS, env hardening, mock out of prod bundle, Sentry EU, CLAUDE.md + `.claude/` agents and workflows | M0 | **Merged** 2026-11-30 | [#6](https://github.com/kOkO34344/my-demolay-bulgaria/pull/6) |
| M2a | Screens: profile (password change), notifications page and preferences, resources and rituals, My Chapter and directory, members roster | M1 | **Merged** 2026-12-13 (build `wf_5aba202d-e68`) | [#29](https://github.com/kOkO34344/my-demolay-bulgaria/pull/29) (spec part in [#27](https://github.com/kOkO34344/my-demolay-bulgaria/pull/27)) |
| M2b | Screens: event editor, attendance sheet, seven obligatory days, officer workspace, helpdesk (domain, mock, screens), global search | M1 | **Merged** 2026-12-14 (`710b8c9`) (build `wf_b4f10504-c1e`, closing `wf_552041a0-5fd`). Spec [milestones/M2b.md](milestones/M2b.md) (#34, #36): 7 items, 3 stages, DB item for the helpdesk and the obligatory-day tag; built first | [#40](https://github.com/kOkO34344/my-demolay-bulgaria/pull/40) (spec in #34, #36) |
| M2c | Admin console: roles and special assignments, audit log, chapters, translations, DI-export CSV import (replacing "sync") | M1 | **Spec merged** ([milestones/M2c.md](milestones/M2c.md), #34); owner answers in #36: 9 items, 3 stages, one DB item (M2c.9, the import apply gate); built 2026-12-14 (`wf_3268ec70-6e5`); **Merged** 2026-12-15 (`31c2a03`) | [#47](https://github.com/kOkO34344/my-demolay-bulgaria/pull/47) (spec in [#34](https://github.com/kOkO34344/my-demolay-bulgaria/pull/34), #36) |
| M3 | Supabase core: schema, generated grants, `can()`, RLS, RPCs, audit, storage, auth hooks, fixes for logic bugs 1–9, pgTAP and parity tests | M1 | **Merged** 2026-12-13 (build `wf_39a6e7b7-5c5`) | [#32](https://github.com/kOkO34344/my-demolay-bulgaria/pull/32) (spec in [#28](https://github.com/kOkO34344/my-demolay-bulgaria/pull/28)) |
| M4a | Supabase repositories: the app talks to Supabase (all 16 repositories, GoTrue sign-in, error mapping, storage links), e2e on a local Supabase. No external account needed | M2a–c, M3 | **Merged** 2026-12-22 (`3302745`; build `wf_27060466-130`, review `wf_4363a096-cac`); six more review fixes by `gio-atp` in [#61](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/61). Spec [milestones/M4a.md](milestones/M4a.md) | [#57](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/57) (spec in [#51](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/51)) |
| M4b | Edge functions and services (email, SMS codes, invitation email, ritual watermark, avatar resize, cleanup jobs, audit checkpoint) and staging live. Built by `kOkO34344` | M4a | **Code merged** 2026-12-23, staging open. Spec [milestones/M4b.md](milestones/M4b.md): 9 items plus M4b.10 and M4b.11, 4 stages, one DB item (M4b.1, band 92). Stages 1 and 2 on `main` with #67, stages 3 and 4 with #71; the fixes and the review with #73. Done when the staging gate has passed once on staging; its scripts are prepared in [#95](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/95) | spec in [#51](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/51) |
| M2d | People registry, claim links, first sign-in, minors and parents. Built by `gio-atp`, like the five rows below | M4a | **Merged** 2026-12-23. Spec [milestones/M2d.md](milestones/M2d.md), band 93 | spec in [#55](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/55); [#75](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/75) |
| M2i | Launch content and open calendar, legal texts in the app, feed for seniors and parents | M2d | **Merged** 2026-12-24 ([milestones/M2i.md](milestones/M2i.md), band 98) | spec in [#63](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/63), amended in [#64](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/64) (open); [#83](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/83) |
| M2e | Officers, terms and minutes | M2f | Not started; spec re-verified 2026-12-24 ([milestones/M2e.md](milestones/M2e.md), band 94) | spec in [#55](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/55); [#91](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/91) |
| M2f | Dues, bank transfers and receipts | M2i | **Merged** 2026-12-24, before M2e (DECISIONS 2026-12-23) ([milestones/M2f.md](milestones/M2f.md), band 95) | spec in [#55](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/55); [#92](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/92) |
| M2g | Usage analytics, uploads with approval, parents' feed, role tips | M2f | **Being built**: M2g.1 and the data layer of M2g.4 on the branch; M2g.2, M2g.6 and M2g.10 on `main`; the rest open ([milestones/M2g.md](milestones/M2g.md), band 96) | spec in [#55](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/55); [#93](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/93), parts in [#88](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/88), [#89](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/89), [#90](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/90) |
| M2h | Messages, group chats, comments, help center, application form, calendar import | M2g | **Being built**: only the shared edits (M2h.0) and the `chat` notification category on the branch ([milestones/M2h.md](milestones/M2h.md), band 97) | spec in [#62](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/62); [#94](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/94) |
| M2j | Engagement features from the old app. Built by `gio-atp` | M2h | Spec merged (docs/milestones/M2j.md) | spec in [#74](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/74) |
| M5 | Public site (`apps/web`): sections, news from `public_posts`, chapters, programmes, charity, enquiry form with Turnstile, SEO | M1, M3 | Not started | |
| M6 | Launch readiness (Phase 1 gate): GDPR export and erase, retention, backups, security scan, RLS attack run, data import, cutover, testers | M4a, M4b, M5 | Not started | |
| M7–M10 | Phase 2: event payments, dues and ledger, recurring donations, mass email | M6 + Stripe | Not started | |
| M11–M13 | Phase 3: library + video, messaging with moderation, alumni and donors, transparency | Phase 2 | Not started | |
| M14 | Phase 4: export from the rented app, verify, switch off | Phase 3 | Not started | |

## Current milestone checklist: M1 (full spec in [milestones/M1.md](milestones/M1.md))

- [x] M1.0 Workspace move: the app is in `apps/member`, the root `package.json` has npm workspaces, versions are unchanged, 784/784 unit and 12/12 e2e pass
- [x] M1.6 Agent setup:
  - `CLAUDE.md`
  - `.claude/settings.json` (subagent model Sonnet 5.5, since 2026-12-22 Sonnet 5.6, worktrees from HEAD)
  - `.claude/agents/*` (Sonnet)
  - `.claude/workflows/build-milestone.js`
  - `E2E_PORT` for parallel e2e runs
- [x] M1.7 DECISIONS.md entry: production architecture
- [x] M1.1 `ci`: GitHub Actions (quality, e2e, bundle), Dependabot, CODEOWNERS (`* @kOkO34344`), PR template, `.nvmrc` (24)
- [x] M1.2 `headers`: CSP with an inline-script hash, HSTS (no preload), COOP/CORP; the same headers on `vite preview`, so e2e runs under the production CSP
- [x] M1.3 `bundle`: demo mode defaults to `DEV` (off in production builds), build-time env validation, mock/seed/credentials out of `api` builds, `npm run check:bundle`
- [x] M1.4 `monitoring`: Sentry (EU only) loaded only with a DSN, PII scrubbing of events, breadcrumbs and spans, React root error hooks
- [x] Review and fix (workflow `wf_5919c521-252`, plus one orchestrator fix); PROGRESS.md updated; M1 PR opened
- [x] Protect `main`: ruleset 28409370 (PR, 1 approval + code owner, owner may bypass only through a PR, no force push or deletion). The bypass was lost in the move to `DeMolayBG` on 2026-12-22 and restored the same day
- [x] Add the required checks `quality`, `e2e`, `bundle` to ruleset 28409370. **Done 2026-12-12** after the repo became public (GitHub Actions app 15368; branches need not be up to date with `main`).
- [x] Add `db` to the required checks. **Done 2026-12-13** after its first green run on `main` (run 49113082028). `db.yml` runs on every pull request, with no path filter, so no PR can wait on a check that never starts.

## Done milestones

- **M0** (PR #5, merged): post editor, approval queue, photos and public sign-off. 784/784 unit, 12/12 e2e.
- **M1** (PR #6, merged): foundation. 810/810 unit, 12/12 e2e under the production CSP, `check:bundle` clean.
- **M2a** (PR #29, merged 2026-12-13; spec in #27): member screens. 998/998 unit, 76/76 e2e, `check:bundle` clean.
- **M3** (PR #32, merged 2026-12-13; spec in #28): Supabase core. 71 migrations, 56 pgTAP files with 2723 tests, `db` CI green on `main`.
- **M2b** (PR #40, merged 2026-12-14; spec in #34, #36): officer screens. 1379/1379 unit plus 9/9 supabase, e2e 188 passed (8 skipped, 0 failed), 62 pgTAP files with 2991 tests, `check:bundle` clean.
- **M2c** (PR #47, merged 2026-12-15; spec in #34, #36): admin console. 1806/1806 unit plus 9/9 supabase, e2e 290 passed (8 skipped, 0 failed), 63 pgTAP files with 3075 tests, `check:bundle` clean.
- **M4a** (PR #57, merged 2026-12-22; spec in #51): Supabase repositories. 2388 unit, mock e2e 290 passed (8 skipped), integration 168, stack e2e 108, pgTAP 66 files with 3189 tests, `check:bundle` clean.

## Known issues to fix (from the 2026-11-30 audit)

**Production blockers (M1):**
- [x] No CI; `main` is not protected. **Fixed:** CI in M1, and ruleset 28409370 on `main`.
- [x] No CSP or HSTS in `vercel.json`. **Fixed in M1.**
- [x] No error reporting. **Fixed in M1:** Sentry EU (opt-in by DSN) and React root error hooks.
- [x] `VITE_DEMO_MODE` defaults on. **Fixed in M1:** it now defaults to `DEV`.
- [x] Seed data and plaintext demo passwords ship in every bundle. **Fixed in M1** for non-mock builds; CI's `bundle` job checks it.
- [x] The API layer (`src/data/api/*`) targets FastAPI REST rather than Supabase. **Replaced in M4a** (#57, merged 2026-12-22).

**Logic bugs to fix in the real backend (M3/M4), not port:** (M3, #32, merged 2026-12-13, fixed the database side of 1–9, each with pgTAP tests; the app side moves with M4.)
1. [x] Pre-approved invitations trust the DeM IDs the invitee types in, so a parent could link to any minor. Take the IDs from the invitation row, and enforce unique DeM IDs. **Fixed:** the database side in M3, the app side in M4a (#57).
2. [x] Rosters leak email addresses, because `username` is the email. **Fixed in the mock** (M2a, #29); the real fix is M3's.
3. [x] Expelled accounts can sign in. **Fixed in the mock** (M2a, #29); the real fix is M3's.
4. [x] RSVP capacity check is read-then-write, so events can be overbooked. Needs an atomic RPC. **Fixed:** the database side in M3, the app side in M4a (#57).
5. [x] `boundPolicy.checkAssignRole` passes `currentRole` instead of `currentRoles[]`. **Fixed:** the policy takes the array, M3 checks all open roles server-side, and the M2c screens (#47) pass every open role of the target (spec row S9).
6. [x] A changed phone number in `updateOwnProfile` isn't re-verified by SMS. **Fixed in the mock** (M2a, #29); the real fix is M3's.
7. [x] Onboarding insights have no minimum group size, so small chapters can reveal individual minors. **Fixed:** the database side in M3, the app side in M4a (#57).
8. [x] Public `invitations.preview(token)` exposes email, names and DeM IDs. **Fixed:** the database side in M3, the app side in M4a (#57).
9. [x] 1:1 adult–minor messages exist with no audit. Hide them until Phase 3. **Fixed in the mock** (M2a, #29); the real fix is M3's.

**Found in the M4a passes (2026-12-22), older than M4a, for a later PR that touches these screens:**
- [ ] A person with some administration rights who opens a section they may not see gets two main headings ("Administration" and "You don't have access"). Only reachable by typing the address.
- [ ] Some buttons have a spoken name that does not contain their visible text (WCAG 2.5.3), so voice control cannot find them: "End role", "Create mapping", the chapter's "Members" button, and the account menu.

**Flaky CI job (2026-12-22):** `db (slot copy fallback)` failed once on `main` (run 51119933386) because port 55322 was already taken on the GitHub runner. The required `db` job passed in the same run, and the next run on `main` was green.

## Blockers and owed items

**To provision (only DNS for demolay.bg exists today). Decided 2026-12-14: the owner creates and pays for the accounts, with a step-by-step checklist from Claude. Changed 2026-12-20: free plans for now; staging is needed for M4b:**
- [x] Supabase account, **Free plan** (owner, 2026-12-20). **Staging project `my-demolay-bulgaria`, ref `vxsecjnmlfxlwfnjycqo`, Central EU (Frankfurt)** (created by the owner 2026-12-21, replacing an Ireland project), linked to the GitHub repository with "Deploy to production" off; public sign-ups off. Fictional data only; never the production project The Free plan has no backups, pauses idle projects and caps uploads, so the production plan is an open owner question before M6
- [x] Vercel account, **Hobby (free) plan** (owner, 2026-12-20). The owner connected the GitHub repository to Vercel project `zappy3/my-demolay-bulgaria` (2026-12-21); Claude fixed its build settings; builds are paused ("Don't build anything") until M4b points production at the `staging` branch (see the session log). **The whole project uses only this account, production included** (owner, 2026-12-24). Hobby is for non-commercial personal use, so the production plan is an open owner question before M6
- [ ] Email: **changed 2026-12-23, Gmail instead of Resend** (confirmed by the owner): the app sends through the Foundation's Gmail account, with no Resend account and no DNS records for now. The provider is in `gio-atp`'s [#70](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/70) (merged). Still owed: the Gmail address and app password as function secrets. Supabase Auth needs no SMTP settings, because its emails go through the `send-email` function
- [ ] SMS provider, with a DPA: **decided later** (2026-12-21); M4b builds a Twilio adapter and keeps SMS in the development inbox until then
- [ ] Sentry, EU region: none yet (2026-12-20)
- [ ] Cloudflare Turnstile: none yet (2026-12-20; needed for M5)
- [x] Docker Desktop running locally (started 2026-11-30: 10 CPUs, 8 GB VM). Verified a database-only Supabase stack: CLI 3.4.0, `supabase/config.jsonc`, Postgres 17.12 with `auth`, `storage` and pgTAP, about 70 MB each. Two stacks ran side by side on shifted ports.
- Running cost estimate: €55–75 a month, against the €100 cap.

**Dependabot PRs (2026-12-21):**
- [x] #50 minor-and-patch group, **merged by the owner** 2026-12-21 (`159c60e`) (18 updates, including TypeScript 7.1.2, typescript-eslint 8.76, Playwright 1.66.1 and Supabase CLI 3.7.0). Its `quality` check failed on one lint error: typescript-eslint 8.76 reports `eventReadyIssues(input as never)` in `features/events/eventForm.ts` as an unnecessary assertion. Fixed on the Dependabot branch (`5ba5213`, the cast removed; Dependabot no longer rebases this PR by itself). Locally: typecheck, lint, format:check pass; unit 1806/1806 plus supabase 9/9; e2e 290 passed, 8 skipped, 0 failed; `check:bundle` clean. **CI green on `5ba5213`** (all five checks). `npm run e2e:install` was run on this machine for Playwright 1.66.1.

**Dependabot PRs (2026-12-14):**
- [x] #38 minor-and-patch group (20 updates), **merged by the owner** (`ad24ff9`).
- [x] #39 `vite-node` 6, **merged by the owner** 2026-12-14 (`668ae2b`) (supabase workspace: `db:gen`, `db:gen:check`, `db:shape`). Its lockfile conflicted after #38 and #40 merged; Dependabot rebased it onto `main` (`00600dc`). The diff is `supabase/package.json` and the lockfile: vite-node 6 uses the root Vite 8, so its private Vite 7 copy and the `esbuild` it needed go (nothing in the repo imports esbuild; Vite 8 lists it as an optional peer). Checked locally on `main`: `db:gen:check` up to date, supabase typecheck, lint and 9/9 tests, format:check. **CI green on `00600dc`** (`quality`, `e2e`, `bundle`, `db`, `db (slot copy fallback)`); mergeable, waiting for the owner's approval.

**Dependabot PRs (opened 2026-12-07, all green on CI; reviewed 2026-12-12):**
- [x] #20 minor-and-patch group, **merged by the owner** (`ed38c14`). Includes Playwright 1.65.2: run `npm run e2e:install` locally.
- [x] #21 `@testing-library/jest-dom` 8, **merged by the owner** (`53bc3d0`).
- [x] #23 `jsdom` 31. Its lockfile conflicted after the three merges; Dependabot rebased it onto `main` (`09beafb`). **Merged by the owner** 2026-12-12.
- [x] #22 TypeScript 7, **merged by the owner** (`89e9313`). Note: `typescript-eslint` 8.74 accepts `typescript <6.1.0`, so npm nests 7.0.2 under `apps/member` (used by `tsc -b`) and keeps 6.0.3 at the root (used by lint's type-aware rules). Revisit when typescript-eslint supports 7; the M3 `supabase` workspace should take TypeScript from the root the same way.

**Dependabot PRs (fixed 2026-12-01):**
- [x] #10 minor-and-patch group, **merged by the owner** (`467c160`): fix commit `2fc1ff7` on the Dependabot branch. Its lockfile had vitest under `apps/member/node_modules`, out of reach of jest-dom's type augmentation (313 TS2339). It is now re-resolved from `main`'s lockfile. The 31 shadcn ui files use `import type * as React` (typescript-eslint 8.74).
- [x] #17 replaces #11 and #14: i18next 27 and react-i18next 18 together (18 requires 27). `errorMessageKey()` always returns a params object, because `t()` no longer takes `undefined`. **Merged by the owner** (`aabc109`). Dependabot closed #11 and #14 by itself.
- Note: the root `overrides` entry for `eslint-plugin-jsx-a11y` → eslint 10 has no effect, because npm does not apply overrides to peer dependencies. A fresh resolve nests eslint 10 under `apps/member` and puts eslint 9 at the root for jsx-a11y (peer `<= 9`). Lint passes. Revisit when jsx-a11y supports eslint 10.

**Branch protection (decided 2026-12-12):**
- [x] The owner made the repository **public** (2026-12-12), so ruleset 28409370 is now enforced on `main`, with the required checks `quality`, `e2e` and `bundle`. Before the switch, the whole history (81 commits) was scanned: no credentials, keys or tokens; all emails are example domains or test Sentry hosts; phone numbers are placeholders. The only real address is the owner's commit email, which was public before 2026-11-30 too. CI uses `pull_request` (not `pull_request_target`), has an explicit permissions block, and the repo has no Actions secrets.
- [x] **Changed 2026-12-22 (18:38, by `gio-atp`):** ruleset 28409370 asks for 0 approvals, no code-owner review and no approval of the last push. A pull request, the four required checks and resolved conversations are still required. **Kept by the owner (2026-12-22):** either organisation owner may merge without a review. This differs from brief constraint 10 ("the product owner approves every merge").
- [ ] `e2e-supabase` is not a required check yet (it is green on `main`). It would also apply to `gio-atp`'s PRs, so the two owners decide.

**Collaborators (decided 2026-11-30):**
- The repo stays on `kOkO34344`'s account. **Changed 2026-12-22:** it is in the organisation `DeMolayBG`, owned by `kOkO34344` and `gio-atp`.
- The owner (`kOkO34344`) is the product owner who approves merges.
- [x] `AleksandarYosifov` invited with Write access (2026-11-30, invitation 347455474; expires after 7 days if not accepted).
- [x] `joro2404` and `gio-atp` invited with Write access (2026-12-12, invitations 351274507 and 351274508; expire after 7 days if not accepted).
- [ ] Any further collaborators' usernames, from the owner.

**Owed by the product owner / Executive Director:**
- [ ] Subdomain layout: demolay.bg + my.demolay.bg (recommended)
- [x] OK to replace the "sync" engine with a CSV import of the DeMolay International export. **Decided 2026-12-13:** yes.
- [ ] Signed privacy notice, terms and photo consent, with versions. **2026-12-14: who writes them is not decided; the owner will discuss it later.** Blocks real signups (M6)
- [ ] Retention windows (rejected accounts in the audit log, messages)
- [ ] DeMolay International member export, and named holders of chapter and national offices
- [ ] Crimson Pro Cyrillic fallback confirmation, and the jurisdictional logo
- [ ] Where the enquiry form sends its data
- [ ] Who the system administrators are (at least two recommended: the last administrator cannot be removed, and only a sysadmin applies registry imports). **Not decided yet** (2026-12-13)
- [ ] Annual dues amounts and the Foundation Stripe account (Phase 2)
- [x] Whether the GitHub repository stays public. **Decided 2026-11-30:** private. **Changed 2026-12-12:** public again, so the ruleset is enforced without GitHub Pro.

---

## Session log

### 2026-12-24: staging prepared; checks of M2g and M2h repaired

- **Merged by `gio-atp` since the last entry:** M2d ([#75](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/75)), M2i ([#83](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/83)), M2f ([#92](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/92)), the security hardening ([#81](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/81)), email code only at launch ([#76](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/76)), search, the chapter questionnaire, the PDF reader, role tips and smaller parts. Production was installed on 2026-12-23 (`docs/PRODUCTION-RUNBOOK.md`).
- **Staging, before the first run ([#95](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/95)):**
  - `staging.sh functions` did not pass the import map, which the server bundler needs.
  - The staging gate waited for a text message, but a project without the `phone_verification` row sends none. The gate now follows what signup answers.
  - Checked on a full local stack: gate 13 of 13 with the codes on; signup, suspension, contact change and recovery 5 of 5 with the codes off, in staging mode.
  - Still not proven until the first real run: the hosted function deploy, the Management API field names and the scheduler.
  - `.env.staging.local` exists in the main checkout with the non-secret values only. This Mac has no `psql` and no Homebrew, so the schedules go through `schedules --dry-run` and the SQL editor.
- **M2g ([#93](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/93)) and M2h ([#94](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/94)), at the owner's request, check fixes only:**
  - M2g: four usage RPCs without an adapter entry, a test that found the old form's button, and a link locator that also matched the new "Parents" menu entry.
  - M2h: the `chat` notification category was missing from the database (new migration `20260101970020`, with 20 pgTAP tests), and the generated email labels were out of date.
  - **Checks on M2g (`5b82106`):** typecheck, lint, format, real-data check; unit 3,845 + 481; mock e2e 415 passed, 12 skipped, 1 failed (`smoke.spec.ts:112`, mobile, a 30 s timeout while two suites ran at once; 10 of 10 on repeat, and it passed in CI). Only test files changed, so the stack suites were not repeated.
  - **Checks on M2h (`ba923c9`):** static checks, `db:gen:check`, `db:types:check`, migration lint; unit 3,843 + 481; pgTAP 4,698; integration 202; full-stack e2e 137; functions integration 55; staging gate in local mode 13 of 13. The mock e2e was not repeated (it passed in CI, and no app file changed).
- **After the push:** M2h ([#94](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/94)) is green on GitHub (all eight checks). M2g ([#93](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/93)) failed `quality` again on `3f36e06`, a later unfinished commit by `gio-atp`: two lint errors and six unformatted files. A fix is a local commit only (`81a6593`), because those files are still being edited.
- **[#95](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/95) merged** with all checks green.
- **[#94](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/94) (M2h) was merged by accident** at 20:46 (`cda8728`). It holds only the shared edits and the `chat` notification category; Messages, Applications, the application form and Reports open a "coming soon" page. The work is safe on `milestone/M2h-communication`, and the DB run on `main` is green with it.
- **The revert, [#96](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/96), is open but blocked.** Its files are identical to `452f211`, the commit before the merge, but the required `db` check refuses it: `check-migrations.sh` never lets a pull request remove a migration that is on `main`, and M2h added two (`20260101000907_authz_reference_a21d52d4`, `20260101970020_chat_notify_category`). The owner decides between a small PR that only hides the unfinished pages and merging #96 with the administrator override.
  - Until that is settled, do not apply the migrations of `main` to production.
  - Only if #96 is merged: after merging `main` into `milestone/M2h-communication`, run `git revert 8f670ee` there. Otherwise that merge silently deletes the M2h work on the branch.
  - Either way the rest of M2h needs a new PR.
- **Vercel (owner, 2026-12-24): the whole project uses only the owner's account `zappy3`**, for staging, production and anything later. `gio-atp`'s Vercel project is not to be used; it is still connected to the repository.
- The first full local stack of the day can answer 500 (`WorkerUnavailable`) while the edge functions compile. Calling each function once first avoids it.

### 2026-12-22 (night, later): M4a merged; M4b started

- **Start:** `main` `7712529`, every check green. Merged since the last entry: #57 (M4a) and #58 (tracker) by `gio-atp`, #59 (agents on Sonnet 5.6) by the owner, then #56 (Dependabot), #60 (CODEOWNERS now lists `@kOkO34344` and `@gio-atp`), #61 (six M4a review fixes), #62 (M2h spec) and #63 (M2i spec) by `gio-atp`. #64 (M2i amendments) is open.
- **Who builds what:** `kOkO34344` builds M4b; `gio-atp` builds M2d, M2i, M2e, M2f, M2g and M2h, in that order. **The owner's instruction: this side does not touch `gio-atp`'s work** (branches, PRs, specs), nor the shared ruleset and `build-milestone.js` that their builds use.
- **Owner answers (2026-12-22):** start M4b; keep the `main` ruleset with 0 approvals; private messages in M2h, adult to minor included, are approved as specified (the spec's note for counsel stays).
- **Found while planning M4b:** as written, M4b commits `supabase/.remote-applied` at the first staging apply, and `check-migrations.sh` then refuses band-numbered migrations. M2d to M2i use bands 93 to 98, so they could not merge afterwards. M4b will rebuild staging on every apply instead (fictional data only) and write the marker at the first production apply (M6). Tester data on staging is lost at each rebuild.
- **Cleanup:** the 15 merged M4a worktrees and their local branches are gone, and the remote branches `milestone/M4a-supabase-repositories` and `feature/agents-sonnet-5-6`. `wip/m2b0-routes-nav` is kept.
- **M4b.0, baseline of `main` on this machine:** all green (unit 2,355 + 40, pgTAP 3,194, integration 169, both e2e suites).
- **M4b.0, what the spikes settled** (details in the spec, "Verified facts"):
  - GoTrue accepts our password hash at signup, so no SQL workaround is needed. An email change is one hook call with two codes; real payloads are committed as test fixtures.
  - Deno comes from npm, so there is nothing to install by hand. The Lato font had to be unpacked for the PDF watermark; Cyrillic names read back correctly from every page.
  - The trustworthy client-address header differs between local and hosted, so it is a setting, and the staging gate will prove it.
  - 26 of the 30 seeded resources have ids a strict check refuses; the function contracts now accept every Postgres id.
  - A full stack with the edge runtime needs about 0.6 GB, so two builders can each run one.
- **M4b.0, shared edits:** ten function stubs, contracts for all ten functions, `edgeErrors` texts in bg and en, the sink table, band 92, `db-slot.sh` with the edge runtime, `sync`, `logs` and a limit of two full stacks.
- **Known flaky test:** `PositionMappingPage.test.tsx` ("creates NAT_INSPECTOR...") timed out once in CI on this docs-only branch; the same code passed on `main`. A second run failed on another test. Cause: slow GitHub runners (the same suite takes 190 to 310 s) and a wait limit of 1 s. **Fixed by [#66](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/66)** (limit 4 s), merged by the owner.
- **M4b.0 committed** (`a072c1e`, merged with `main` after #64 as `644905e`). Checks: typecheck, lint, format, unit 2,355 + 49, `functions:ci`, mock e2e 290 passed and 8 skipped, bundle; database block on slot 8 (pgTAP 3,194); full stack with the edge runtime: integration 169, e2e 108. Vite allows one preview per checkout, so the two e2e suites cannot run at once in one worktree.
- **M4b stage 1** (run `wf_c4d4dc08-af9`, 3 agents, 21 minutes): M4b.1 (19 service-only SQL functions, three closed tables) and M4b.2 (function core, providers, sinks, `health`, `dev-sink`) merged with no conflict and no lost item. Claude read the SQL and the core. One fix: a mail whose worker crashes five times now ends as failed instead of being retried for ever. Checks on the merged tree: pgTAP 3,340, unit 2,355 + 150, Deno 21, integration 169, both functions answer through the real gateway.
- **M4b stage 2** (run `wf_c2fcdd5c-718`, 4 agents, 26 minutes): M4b.3 (outbox worker, notification emails from the app's own texts), M4b.4 (GoTrue email and SMS hooks, M4a's mail helpers moved to the sink) and M4b.5 (signup codes, verify and finalize, invitation emails) merged with no conflict. Checks on the merged tree: unit 2,355 + 196, Deno 80, hooks against real GoTrue 6, integration 169, full-stack e2e 108.
- **Found by Claude's reading of stage 2, now items M4b.10 and M4b.11:** the limit of texts per phone number was counted under two spellings; a repeated confirmation could lose a signup; anyone could trigger sign-in codes the app does not use; a digest that could not be sent waited for the next day or week; notifications show `chapter_secretary` instead of the role's name (in the app since M4a, and now in emails).
- **M4b stage 3** (run `wf_8424f2de-739`, 5 agents, 29 minutes): M4b.6 (ritual watermark, signed links, profile pictures), M4b.7 (four scheduled jobs and the schedule SQL), M4b.10 and M4b.11 merged with no conflict. Checks on the merged tree: unit 2,360 + 263, Deno 167, pgTAP 3,348, full-stack e2e 108.
- **After stage 3 (Claude):** the hooks test left an unfinished phone change on the demo member and made two app integration tests fail when it ran first; it now cleans up after itself (hooks 6, integration 169, hooks again 6: green). Downloads have their own rate limit. The code `mapping_changed` no longer shows in the audit log.
- **#65, #66 and #67 merged by `kOkO34344` on 2026-12-22.** #67 was the unfinished `milestone/M4b-edge-staging` branch (M4b.0, stages 1 and 2). `main` is green on all four workflows and the app does not call the functions yet (`VITE_FUNCTIONS_ENABLED` is off), so nothing is reverted. Two consequences: band 92 migrations up to `20260101920040` are fixed now (the digest retry moved to its own file, `20260101920050`), and the review round compares against `main` before #67 (`739c282`), so it still covers all of M4b.
- **For M2d to M2i:** the nightly sweep deletes files in `post-photos`, `avatars` and `event-images` that no known column references. A migration that stores such a path in a new column or table must extend `storage_orphans` (DECISIONS, M4b item 40).
- **M4b stage 4** (run `wf_3772d16a-a2c`, 3 agents, 58 minutes): M4b.8 (functions integration tests, seven browser flows against the real functions, the staging gate script, the CI steps) and M4b.9 (staging scripts, manual deploy workflow, production gate, secret scan, `docs/STAGING.md`) merged with no conflict and no lost item.
- **Checks on the merged tree (`c7d61c3`, 2026-12-23):** by the integration agent: typecheck, lint, format, unit 2,387 + 385, Deno 167. By Claude: integration 170, full-stack e2e 126, functions integration 49, staging gate in local mode 13 of 13, `check:bundle`, migration lint and secret scan: green. Mock e2e: 289 passed, 8 skipped, **1 failed** (`helpdesk.spec.ts:175`, mobile), while the full-stack suite ran beside it; alone it passed 12 of 12 times.
- **Open points before the closing M4b PR:**
  - `/members` at 320 px scrolls sideways by 30 px when a name is about 32 characters long. The flow tests use shorter names now, so no test shows it. To fix, with a test.
  - Helpdesk: under load one Escape closed the confirmation and the drawer behind it (the failed test above). The screen is from M2b; to look at.
  - The production gate wants `service_gate_probe` to be absent, but a migration on `main` creates it everywhere. Decide: a migration that drops it before the first production apply, or another check (M6).
  - Not proven until the owner's first staging run: the Management API's field names, `functions deploy --use-api`, and whether hosted GoTrue sends the phone change code with the default phone provider setting.
  - Claude has read the app changes and the deploy workflow of stage 4, not yet the staging scripts line by line. The spec needs an "as built in stage 4" note, the README a staging section.
- **Owner:** the watermark is a pale grey diagonal line of name, date and code plus a small footer; it can be made stronger (one constant).
- **2026-12-23, Gmail replaces Resend (owner):** #70 is written against `main` (stages 1 and 2) and merges into `milestone/M4b-edge-staging` without conflicts, but stages 3 and 4 do not know Gmail yet. After #70 is merged, and before the review round, this side adds on the M4b branch:
  - `scheduled/index.ts` passes `smtpConnect` (without it every scheduled job fails when `EMAIL_PROVIDER=gmail`).
  - `scripts/lib/staging.mjs` sends `GMAIL_USER`, `GMAIL_APP_PASSWORD` and `EMAIL_FROM_NAME`, and treats the password as a secret.
  - `staging-gate.mjs` and `production-gate.sh` accept `gmail` as a real provider; `docs/STAGING.md` describes it.
  - A DECISIONS entry, because item 8 of 2026-12-21 (Resend in early January) no longer holds.
- **2026-12-23, preview for the owner:** the merged build (`c7d61c3`) runs on this machine on slot 9 with the real functions; sign-in, recovery code, invitation email, notification email and a watermarked ritual were tried and work, with no console errors.
- **2026-12-23, #70 and #71 merged by `gio-atp`.** #71 brought the M4b branch to `main` as it was at `c7d61c3`, before the review round and without the fixes below. Nothing is deployed by it. The rest of M4b therefore comes with one more PR.
- **2026-12-23, open points fixed on the M4b branch (`9f27be7`):**
  - Escape closed a confirmation and the drawer behind it. Measured in a browser without a pause: 28 of 29 tries before, 0 of 30 after. This also explains the failed `helpdesk.spec.ts:175`.
  - Long names wrap on phone cards; a flow test signs up a member with such a name.
  - `service_gate_probe` is created by the seed instead of a migration. The four checks of `production-gate.sh --before-apply` pass on a database without seeds and fail on a seeded one.
  - Gmail: `scheduled` **and `send-sms`** now pass the connection (both would have failed with `EMAIL_PROVIDER=gmail`), and the staging scripts, both gates and `STAGING.md` know Gmail. No real email has been sent yet.
  - The staging scripts were read line by line; nothing serious. A second gate run on one day reaches the daily limit of texts, which `STAGING.md` now says.
- **Checks on `9f27be7`:** typecheck, lint, format, unit 2,393 + 420, Deno 167, migration lint, secret scan, integration 170, mock e2e 292 passed and 8 skipped, full-stack e2e 127. Run before the Gmail commits only: pgTAP 3,348, functions integration 49, staging gate in local mode 13 of 13, database types.
- **2026-12-23, M4b review round** (run `wf_7514a6a5-836`, 19 agents, 27 minutes): 8 lenses over everything since `739c282`; 12 findings confirmed (1 high, 7 medium, 4 low; two pairs are the same problem), none refuted. The security, privacy and SQL lenses found nothing. All fixed in `7fd41a1`: waiting mail survives a refusing sender (daily limit, revoked password), one invitation mail per link and day, unreached digests go to the hourly retry, function errors keep their bg/en text, emails wrap at 320 px, digest lists, secret rotation also on GitHub, the production refusal in the deploy workflow, the secret scan for the Gmail password.
- **After reading the fixes (`8454cfb`):** mail is also kept when Gmail cannot be reached, and a hiccup delays the queue by 5 minutes instead of an hour.
- **Checks on `8454cfb`:** typecheck, lint, format, unit 2,395 + 424, Deno 173, pgTAP 3,351, integration 170, functions integration 50, staging gate in local mode 13 of 13, mock e2e 292 passed and 8 skipped, full-stack e2e 127, bundle, generated files and types, migration lint, secret scan; the production check before the first apply; the changed texts in 48 views; no private data in 2,539 log lines of the functions.
- **To watch:** `EventEditorPage.test.tsx` ("saves the image after the event exists...") failed once while the machine was busy and passed afterwards. Not from M4b.
- **Done with:** the M4b build in four stages, with a private copy of the workflow that stops when an integration skips a branch (the M4a lesson) and runs two builders at a time.

### 2026-12-22 (late night): M4a checklist finished; #57 ready for the owner

- **Viewport sweep** on a Supabase build: 7 personas, 31 pages, 4 widths, light and dark, English and Bulgarian (444 page loads, 2,220 views): no horizontal scroll, no missing heading, no wrong `lang`, no unexpected console error. The first run did not count: the preview ran without `E2E_SUPABASE_ORIGIN`, so every page showed the sign-in screen. The sweep now stops when that happens.
- **Keyboard-only pass** at 1280 and 390 px over sign-in, password reset, phone change, uploads, pickers, invitations and signup. It found four places where the focus was lost, all fixed with tests: after a phone change, after picking an event image, after revoking an invitation (the shared dialog helper now goes to the page heading when the opener is gone), and between the signed-out pages.
- **Manual pass:** wrong password, suspended and pending accounts, a real upload, a signed image (refused without its signature), only the session in the browser's storage, nothing from the database in the service worker cache.
- **README, `.env.example`, CLAUDE.md** describe the Supabase source and the local stack. The spec has a section "Handed to M4b (as built)".
- **Checks on the final tree (`dbf1e89`):** static checks and bundle pass; unit 2388; mock e2e 290 passed, 8 skipped; integration 168; stack e2e 108. CI on `f59b474`: all six jobs green (`e2e-supabase` 6 min 49 s).
- Two older accessibility findings on the administration pages are listed under "Known issues".
- **Next:** the owner merges #59 and #57. Then: `e2e-supabase` becomes a required check after its first green run on `main`, the `m4a/*` branches and the worktree go, and the next milestone starts (M4b or M2d; the owner decides the order).

### 2026-12-22 (night): M4a reviewed and fixed; Vercel and Supabase reconnected

- **Merged by the owner:** [#55](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/55) (`04e7d37`, the M2d to M2g specs), after the wording about the product owner was corrected on the branch. Issue #54 closed by the owner. The ruleset's admin bypass (only through a PR) is restored.
- **Vercel and Supabase reconnected** on the owner's request. Both GitHub Apps are installed on `DeMolayBG` for this repository only.
  - Vercel project `zappy3/my-demolay-bulgaria` relinked by itself; the Ignored Build Step is still "Don't build anything".
  - Supabase staging `vxsecjnmlfxlwfnjycqo` is linked with **"Deploy to production" off** (checked after a reload; the form turns it on by default when a repository is picked).
  - **Open for M4b:** the owner's Vercel team is on Hobby. Vercel's Limits page says Hobby cannot connect to a repository of an organisation, its Git page excludes only private ones; the link was accepted for our public repository, but no build has run yet. The Git page also says that on Hobby the author of a deployed commit must be the owner of the team, so commits by `gio-atp` would not deploy. Try one build at the start of M4b.
- **Agents on Sonnet 5.6** (owner): [#59](https://github.com/DeMolayBG/my-demolay-bulgaria/pull/59), CI green, waiting for the owner. The same change is on the M4a branch.
- **M4a merged with `main`** (`20eb308`) and checked: unit 2369, pgTAP 3189 (66 files), integration 167, stack e2e 107 passed and 1 skipped, mock e2e 290 passed and 8 skipped, all static checks. The 8 stack failures of the morning came from two suites building into the same `dist` folder.
- **Review of the whole M4a diff** (`wf_4363a096-cac`, 18 agents on Sonnet 5.6): 18 confirmed findings (1 high, 12 medium, 5 low), 1 unsure, 1 refuted. No finding in the SQL. **All fixed** in `f59b474`, the unsure one and the build folder included. Two worth knowing:
  - Opening a parent fetched each child's full record: private data of minors reached the browser of staff and a false "private data viewed" audit row was written. Only names are read now.
  - The invitee story in the stack suite was an empty placeholder. It is a real test now: invite, sign up, approval, first event and first post.
- One more bug found on the way: a failed reload of a post dropped the typed text. Fixed with a test.
- **Checks on the fixes:** typecheck, lint, format, bundle; unit and mock e2e (290 passed, 8 skipped); integration 168; stack e2e 108. Two of the new stack tests failed on their first run because of the tests themselves (they read tables that are closed even to the service key); corrected and re-run alone. The full suites run again in CI on `f59b474`. The DB block was not repeated: no SQL changed.
- DECISIONS.md: six entries dated 2026-12-22 (M4a, after the review), one of them a correction: a language change **is** audited, with the field name only.
- **Next:** the rest of the orchestrator checklist, then #57 is ready for the owner.

### 2026-12-22 (evening): repository moved to the `DeMolayBG` organisation

- **Moved on the owner's instruction:** `kOkO34344/my-demolay-bulgaria` is now **[`DeMolayBG/my-demolay-bulgaria`](https://github.com/DeMolayBG/my-demolay-bulgaria)** (public, organisation on the Free plan). Old links redirect. Every other clone should run `git remote set-url origin https://github.com/DeMolayBG/my-demolay-bulgaria.git`.
- **Checked after the move:** issues, PRs, Actions workflows, CODEOWNERS and ruleset 28409370 (active, same four rule types) are there.
- **Changed by the move:**
  - **The ruleset's admin bypass is gone** (`bypass_actors` is empty; before, the admin role could bypass through a PR). CODEOWNERS lists only `@kOkO34344`, and nobody can approve their own PR, so PRs opened from that account (M4a included) cannot be merged until the bypass is restored or a second code owner is added.
  - `kOkO34344` and `gio-atp` are both organisation owners, so `gio-atp` is now Admin on the repository. `AleksandarYosifov` keeps Write.
  - No GitHub App is installed on the organisation, so the Vercel and Supabase links to the repository need reconnecting before M4b.
- **M4a branch pushed** as a backup (`55dfa3b`, 57 commits; scanned first: no secrets or real data). No PR yet; the final checks and the review are still to do.
- **#55 is not merged.** It gained a commit (`dd70a21`, second round of answers; CI green). It still names `gio-atp` as the product owner; the owner said not to make them that, so the wording is to be settled first.
- Next: the owner decides on the bypass and on #55's wording.

### 2026-12-22 (later): PR #55 from `gio-atp` read; awaiting the owner

- **[#55](https://github.com/kOkO34344/my-demolay-bulgaria/pull/55)** ("M2d–M2g specs, owner decisions and handoff", branch `docs/m2d-m2g-specs`, docs only, CI green) was opened by `gio-atp` (Write access). It adds four milestone specs: M2d people registry and first sign-in (band 93), M2e officers and minutes (94), M2f dues and receipts (95), M2g analytics, uploads, parents and role tips (96). They are to build after M4a, one after another on DB slot 8. It also adds a DECISIONS.md entry of 18 decisions that reverses or narrows earlier ones, including brief constraint 1 (minimum age 14 becomes 12, the senior move becomes automatic), and a handoff file, `docs/handoff/2026-12-22-owner-session.md`.
- **Not acted on, pending the owner (`kOkO34344`):** the PR, the handoff and issue [#54](https://github.com/kOkO34344/my-demolay-bulgaria/issues/54) call `gio-atp` the product owner and ask for Admin on GitHub, a CODEOWNERS entry, Owner in the Supabase organisation and Vercel access. This tracker and CODEOWNERS record `kOkO34344` as the product owner. Nothing was merged, approved or granted; the M4a branch was not pushed.
- Next: the owner decides on #54 and #55. M4a carries on as planned (final checks, review, fix round, PR).

### 2026-12-22: M4a build finished; three skipped merges repaired

- **Workflow `wf_27060466-130` finished** (39 agents, all Sonnet, 0 errors, about 9.9 hours including a usage-limit pause at 23:20). All 13 builders were green in their own worktrees except M4a.7 (two cumulative stack specs: a stale "Username" label in the foundation spec, fixed at integration, and one flaky auth spec). Stages 1 to 5 integrated green (stage 5: unit 2200 plus 38, mock e2e 290).
- **What went wrong:** an `npm install` during an integration step (local npm 11.4) dropped the lockfile's `libc` fields and left `package-lock.json` modified in the milestone worktree. The stage 6 and 7 integration agents found the tree not clean and, as told, did not keep their merges: **M4a.10 admin, M4a.11 accounts and M4a.12 helpdesk were never merged** (stage 8 merged M4a.13 parity on top). The review then found eight stub repositories, and the fix round wrote stand-in implementations of the three items in one commit (`5a9879f`, 72 files), edited DECISIONS.md and the spec (agents may not), deferred rows S5 and S7, and reported green. Separately, the workflow's `diffBase` was the local `main`, which had not moved since PR #33, so the review lenses read a much larger diff than M4a's.
- **Repair by the orchestrator (2026-12-22):** local `main` reset to `origin/main` (`e433d43`); the lockfile churn discarded; `5a9879f` reverted (`5f95543`, which also removes its DECISIONS and spec edits); `m4a/admin`, `m4a/accounts`, `m4a/helpdesk` merged in id order (`2c55dcf`, `74c405e`, `c0181ef`; one additive conflict in the shell method list); the one confirmed review finding the stand-in fixed (resource upload: stale server file error and focus to the file input) re-applied (`9cad403`); M4a.13's pending-stub lists removed and `check_assign_role` documented as unused (`29e42f5`). Typecheck clean; final checks running.
- **Lessons for the next milestones:** pass `diffBase: 'origin/main'` (or update the local `main`); keep the local npm from rewriting the lockfile (npm 12 needs Node 24.15 or later; or the integration step skips `npm install` when no `package.json` changed); an integration agent that finds a dirty tree should stop the run, not continue.
- Next: final checks and the stack block, then a review of the whole M4a diff with all nine lenses and a fix round, then the orchestrator checklist and the PR.

### 2026-12-21: #50 to #53 merged; M4a started

- **Start:** the owner merged #50 (Dependabot group, `159c60e`), #51 (M4a and M4b specs, `9ed5706`), #52 (tracker, `b47dee3`) and #53 (workflow credit line, `e433d43`). The worktrees `docs-m4-specs`, `fix-trailer` and `pr50` and their local and remote branches were removed; the tracker branch was fast-forwarded to `main` `e433d43`.
- Docker Desktop was not running; started (10 CPUs, 8 GB VM, engine 29.10.1). `caffeinate -is -w <claude pid>` still runs.
- **M4a.0 started:** branch `milestone/M4a-supabase-repositories` from `main` `e433d43` (`M4A0_BASE`), worktree `.claude/worktrees/milestone-M4a`, `npm ci` clean.
- **M4a.0 baseline** (`M4A0_BASE` `e433d43`): typecheck, lint, format:check; unit 1806/1806 plus supabase 9/9; mock e2e 290 passed, 8 skipped; `check:bundle` clean; DB block on slot 0 green (two resets, pgTAP 63 files 3075 tests, `db:gen:check`, `db:shape`, `check-migrations.sh --lint`, parity 9/9, supabase 9/9).
- **M4a.0 spike** (full stack on slot 9 by hand; CLI 3.7.0, GoTrue 2.199, supabase-js 2.121), all 19 questions answered in the spec ("Verified facts"). The ones that changed the plan:
  - A full stack is six containers, about 0.4 GB in the Docker VM; start 52 s, reset 28 s; a member build peaks at 0.8 GB on the host. Two builders per stage stay the default.
  - Seeded users need four NULL token columns blanked before GoTrue can read them; no identities row is needed.
  - Hook refusals arrive as HTTP 403 with the reason as the message; the recovery code works under PKCE; `createUser` accepts the stored bcrypt hash; Chromium does not upgrade loopback requests, so the e2e preview keeps `upgrade-insecure-requests`.
  - The CLI has no SMS code lifetime setting (local GoTrue keeps 6000 s); the hosted project gets 30 minutes in M4b.
  - **GoTrue stores phones without `+`** while SQL stores them with it: a confirmed phone change lost its `+`, and after an M4b signup a later account update would have written a false "phone changed" audit row. M4a.2 gets a third rule (decision 43).
  - The root `test:e2e` script dropped `--workers=2` (npm read it as its own flag), so the e2e cap was never applied; fixed with a trailing `--`.
- **M4a.0 shared edits (a) to (k)** committed; DECISIONS "2026-12-21: M4a Supabase repositories" (43 decisions) and "2026-12-21: M4a.0 build" (10) appended.
- **Checks on the M4a.0 commits:** `npm ci` (lockfile written with npm 12, which keeps the `libc` fields), typecheck, lint, format:check; unit 1824/1824 plus supabase 25/25; mock e2e 290 passed, 8 skipped (8.5 min: with the cap really applied, two workers instead of the default); `check:bundle` clean; `db:types` and `db:types:check` on slot 8; `check-migrations.sh --band 91` accepts band 91.
- `M4A0_SHA` = `6ce0d608f63a452225a8974e5763efb09d964510` (written into M4a.2's `extra` and `checks` in the workflow arguments).
- **M4a build started: workflow `wf_27060466-130`** (13 items in 8 stages, two builders per stage on full stacks 9 and 10, M4a.2 on slot 8; 9 review lenses with two refuters per finding; up to 3 fix rounds; every agent on Sonnet). A Docker memory watch runs beside it (stops the run above 6 GB).
- **Platforms connected by the owner (2026-12-21) and checked by Claude in the dashboards:**
  - **Vercel** (`zappy3/my-demolay-bulgaria`, Hobby): every build failed because the Root Directory was the repository root (`No Output Directory named "dist"`). Set: Root Directory `apps/member` (so `apps/member/vercel.json` with its build, rewrites and security headers applies), "Include files outside the root directory" kept on (workspace install, `supabase/` contracts), "Skip deployments when no changes" turned off (the app bundles `supabase/` code through `@db`), Node.js 24.x (was 26.x; `.nvmrc` and CI use 24). Vercel Authentication (Standard Protection) is on; no environment variables yet. A manual redeploy asked for an email code (owner only), so the next push tests the settings.
  - **Supabase** (`qxorqbqnrhvberfccdpx`, Free): GitHub integration "Deploy to production" was **on** for `main`, which would have applied all migrations automatically when M4a merges: turned **off** until M4b's first apply. Branching needs Pro (off). "Allow new users to sign up" was **on** although the project address is visible in the public repository's checks: turned **off** (our design creates accounts only through the signup function); "Confirm email" stays on. The project is in **West EU (Ireland)** with the default name, while the architecture decision and M4b say Frankfurt: open owner question.
  - **Owner answers (2026-12-21):** recreate the Supabase project in Frankfurt; pause Vercel builds until M4b. The owner created **`my-demolay-bulgaria` (ref `vxsecjnmlfxlwfnjycqo`, `eu-central-1`, Free, Nano)**, linked it to the repository with "Deploy to production" off, and deleted the Ireland project. Claude turned public sign-ups off there too and checked both settings after a reload. Vercel: the production branch cannot be `staging` before that branch exists ("Branch not found"), so production stays on `main` and the Ignored Build Step is **"Don't build anything"**; the preview built with the new settings before the pause succeeded (`d86b876`). M4b's owner checklist (steps 4 to 6 and 10) creates `staging`, points production at it, sets "Only build production" or the plan's command, the environment variables, and turns Vercel Authentication off for the staging address.
  - Not installed on purpose: Supabase's **Vercel integration** (it would copy service keys into Vercel; M4b decision 22 keeps them out). The owner is turning on **2FA** on both accounts.

### 2026-12-20: M4 scoping answers; M4a and M4b planning started

- **Start:** `main` `a2b7cae` (#48 merged). No open PRs, no worktrees, nothing running. The tracker branch was fast-forwarded to `main`.
- The scoping questions from 2026-12-15 were asked again. **Owner answers (2026-12-20):**
  - **Process:** the planning workflow, as for the earlier specs.
  - **Split:** M4 becomes **M4a** (the app talks to Supabase: all 16 repositories, GoTrue sign-in, error mapping, storage links, e2e on a local Supabase; no external account needed) and **M4b** (edge functions for email, SMS codes, invitation email, ritual watermark, avatar resize, cleanup jobs and the audit checkpoint, plus staging live). Each is one PR.
  - **Accounts:** free plans of **Supabase** and **Vercel** for now. The Resend account and the DNS records come later. No SMS provider, Sentry or Turnstile yet.
- What the free plans mean for the specs (checked against the official docs by the workflow's platform reader): the Supabase Free plan has no backups, pauses idle projects, caps uploads below M3's 500 MiB resource bucket and sends built-in email only to the project team; Vercel Hobby is for non-commercial personal use. The specs plan staging on these plans and ask the owner about production.
- **Planning workflow `wf_81ae9389-125` started** (9 readers, one of them checking platform limits in the official docs; then per spec a drafter, two critics, a reviser and a verifier; then a cross-spec check; about 24 agents, all Sonnet). Output in `.claude/plans/m4/` (local only).
- **Owner answers about members (2026-12-21)**, given after the workflow started, so they are added to the specs afterwards:
  - Almost all members aged 14 to 17 have **their own phone and an email they read**, so minors receive their own codes and emails (M3 question 43, in part).
  - **Staging testers in January: the owner plus 2 to 5 people.** A Free-plan project without custom SMTP emails only its own team, so the Resend account and DNS must be in place before the testers start. That makes them a dated dependency of M4b.
  - Emails and SMS go out **in the member's own language**. Members need a language setting, which does not exist yet: M4a adds it (database column and profile setting), and the M4b senders read it.
- **Planning workflow `wf_81ae9389-125` finished** (23 agents, all Sonnet, no errors; about 14 hours wall-clock). It paused twice overnight: once for a usage limit (until 04:40), and once between about 07:00 and 13:28 with no agent activity, most likely because the Mac slept (the session had no `caffeinate`; one is running now, `caffeinate -is -w <claude pid>`).
  - Drafts: M4a 13 items, 1 DB item; M4b 9 items, 1 DB item. Critics: M4a 30 findings (4 blockers), M4b 45 (8 blockers); all applied, none rejected. Verify: M4a 0 left; M4b 9 left, fixed by the fixer. Cross-spec check: 22 findings (6 blockers: invitation function contract, the language column, M4a's stack names, the ritual download response, persona sign-in, the mail catcher versus the hooks), all fixed in both specs.
- **Orchestrator edits after the run** (both specs read in full):
  - The **message language moves into M4a**, as told to the owner: M4a.2 (renamed `db-rules`) adds `members.language` and `signup_drafts.language` and changes `get_me`, `update_own_profile`, `signup_start` and `signup_finalize` (pgTAP `85_accounts_language.sql`); M4a.4 adds the profile select "Language for emails and text messages"; M4a.11 sends the interface language at signup; M4a decision 42. M4b drops its language migration, pgTAP file and app hunk and only reads the column.
  - The **staging recipient allowlist** (`STAGING_MAIL_ALLOWLIST`) is built in M4b.2's provider factory instead of being a later code change, so switching staging to Resend stays configuration only.
  - **Testers' own email on staging** is left to the owner (M4b-Q12; default fictional personas only, per the brief's "real member data only in production").
  - M4b no longer edits `.claude/workflows/build-milestone.js`. Its commit trailer says Opus 5.5 while the agents run on Sonnet 5.5; that is a separate tooling question for the owner.
- **Spec PR [#51](https://github.com/kOkO34344/my-demolay-bulgaria/pull/51)** (`docs/m4-specs`, `846500c`): `docs/milestones/M4a.md` (862 lines), `docs/milestones/M4b.md` (719 lines), DECISIONS "2026-12-21: M4 scoping and answers about members". Prettier passes (Markdown is ignored). Questions: M4a Q1 to Q15, M4b-Q1 to Q13, each with a default.
- **Owner answers (2026-12-21)**, in `M4b.md` and DECISIONS (#51, `6119c22`): production plans are decided closer to launch (M4b-Q1); staging testers use **fictional accounts only** (M4b-Q12); the owner sets up **Resend and a sending subdomain in early January** (M4b-Q7), and on staging the allowlist then holds only the owner's own address; the SMS provider is chosen later (M4b-Q2).
- **Owner asked (2026-12-21): fix the workflow credit line and PR #50.**
  - **#53** (`feature/build-milestone-trailer`): `build-milestone.js` `TRAILER` now credits Claude Sonnet 5.5, since every commit the workflow makes comes from its Sonnet agents. One line plus a comment; the script parses as the runtime runs it. CI green; waiting for the owner's approval.
  - **#50** (Dependabot group): one lint fix on its branch, all checks green (see "Dependabot PRs (2026-12-21)").
- Next: the owner's review and merge of #50, #51, #52 and #53; in early January the Resend checklist; then M4a.0.

### 2026-12-15 (later): M2c merged; M4 spec started

- The owner merged **#47** (M2c, `31c2a03`). Removed the ten M2c worktrees (each clean) and the `m2c/*`, `worktree-wf_*` and `milestone/M2c-admin-console` branches, local and remote, after checking each is in `origin/main`.
- **M4 spec started** at the owner's request. Inputs gathered: M3.md "Out of scope" (adapter, edge functions, staging with full GoTrue, audit checkpoint, visibility parity, the mock `setStatus` rank rule) and its per-domain M4 prerequisites; M3's 54 owner questions (several answered since; the ones M4 needs: 6 staging, 7 awaiting approval, 8 `last_login_at`, 9 service-role writes, 11 invitation shortcut, 12 login lockout, 16 SMS provider, 27 and 34 uploads, 32 rituals, 36 identifiers, 43 email); the M4 inputs in DECISIONS (M2a, M2b, M2c). 16 repository interfaces, 9 contract files in `supabase/contracts/`.
- Next: the owner's scoping answers, then the spec.

### 2026-12-15: M2c orchestrator checklist; PR #47 opened

- **Start:** `main` `4cd1717` (only tracker merges since the M2c branch point). The tracker commit `8433779` was pushed but had no PR. Nothing was running.
- **`check:bundle` clean.** The CSV reader sits only in the import chunk; the CSV writer is a 219-byte lazy chunk shared by the audit export and the import template.
- **Viewport sweep** (script from `sweep.mjs`, extended): 280 page loads. `admin.demo` on all 11 admin routes, `national.officer.demo` and `advisor.demo` on the tabs they open, at 320/360/390/1280 in light and dark, plus Bulgarian at 360 and 1280. No horizontal scroll, console errors, missing or duplicate `h1`, wrong landing or wrong `lang`. The targets under 24 px are shared patterns that already ship on the M2a and M2b screens and meet WCAG 2.5.8 through its spacing exception: sort headers, stretched row buttons, breadcrumbs, checkboxes with a touch hit area. The permission catalogue and the import review read well at 360 px.
- **Manual import pass:** the sample plus two rows with unique made-up names, reviewed at 360 px, applied, audit entries read. Then a malformed file, a wrong header, an email column, a file over 2 MB and a binary file. No names or birth dates from the file in `sessionStorage`, `localStorage`, `aria-live` regions, the console or the audit log. DeM IDs appear only in the mock database (allowed). Bad files are refused before upload with line and column and no cell values. The console was empty.
  - Not a bug: validation counts 5 exceptions and apply reports 6. The identity mismatch is raised only when the role is applied, as `internal.apply_mapped_role` does.
- **Keyboard pass** (script from `keyboard.mjs`, extended): 19 dialogs and drawers at 1280 and 390 px, plus a Tab walk of every admin page at 390 px. Two problems, both fixed:
  - `8856a48`: closing the chapter **edit** form left focus on the page. The loaded form is a second dialog that replaces the loading one, so it had no opener to return to. `useReturnFocus` and `ResponsiveDialog` gained an optional `returnFocusTo`. A page test and two hook tests (they fail without the fix), and an e2e focus assertion in `admin-chapters.spec.ts`.
  - `c1ae2ad`: below 768 px the shared `DataTable` hides its header row, but its sort buttons and select-all box stayed in the Tab order, so keyboard focus went to 5 or 6 invisible controls on every list (the roster too). They now get `tabIndex -1` below `md`, and a test was added.
  - After the fixes, every dialog passes: focus enters, stays over 25 Tab and Shift+Tab presses, Escape closes, focus returns to the opener. The remaining flags are tall fields and table regions that are partly in view when focused (AA allows this).
- **Docs** `a255bb1`: README status rows (Roles and permissions; Administration console and audit log) and the persona table; DECISIONS "2026-12-15: M2c build", with the M4 hand-over of the changed mock contract. Logic bug 5 ticked.
- **Final checks on `a255bb1`:** typecheck, lint, format:check pass; unit **1806/1806** (142 files), supabase 9/9; e2e **290 passed, 8 skipped, 0 failed**; `check:bundle` clean; DB block on slot 8: pgTAP **63 files, 3075 tests, PASS**, `db:gen:check` up to date, `db:shape` 78/78, `check-migrations --lint` ok (base `origin/main`, 2 added), parity 9/9. Slot 8 is down.
  - The first e2e attempt did not start: Vite 8 refuses a second preview server for the same project while the sweep's preview was running. Stopping it fixed that.
- **PR #47 opened** (`milestone/M2c-admin-console`, 38 commits).
- **CI's `quality` failed** on lint in the new `DataTable` test (an unbound `window.matchMedia` and an unnecessary assertion). The local lint had passed only because its output was piped into `tail`, which hid the exit code. Fixed in `72cf647` with `vi.spyOn`; typecheck, lint and format:check were rerun without pipes and pass. **CI on `72cf647`: all green** (`quality`, `e2e` 10m17s, `bundle`, `db` 2m49s, `db (slot copy fallback)`); mergeable, waiting for the owner's approval.
- Next: the owner's review and merge. After the merge, remove the `wf_ccf0a655-039-*` and `wf_3268ec70-6e5-*` worktrees and the `m2c/*` and `worktree-wf_*` branches.

### 2026-12-14 (evening): crash recovery, M2c build resumed

- **The previous session crashed at 18:07.** At that moment the seven M2c stage-1 builders were in their final checks, each running the full Vitest suite and some running e2e. They had resumed at 17:51 after a usage limit. The session was also running a repeated e2e run for the #43 fix and a background `/code-review`. The load average reached 56 on 10 cores, and every command ended with exit 137. No builder had committed, and the workflow run cannot be resumed from another session (its journal had no finished agent anyway).
- **Nothing was lost.** The work of each builder is saved as a snapshot commit on its item branch: `m2c/audit` `cfcd212`, `m2c/chapters` `0583e9c`, `m2c/translations` `5f291b0`, `m2c/sync` `c52eab8`, `m2c/lists` `8c42dc3`, `m2c/permissions` `cc2be70`, `m2c/registry-db` `bd7745d` (about 13,800 lines added in total). No containers or servers were left running.
- **#43's red `e2e` is a flaky test, not a conflict.** In `search.spec.ts`, the locator `searchbox /Search news/` also matched the News page's own filter box once the feed had rendered. The fix scopes it to the header's "Site search" landmark: **PR #44** (`feature/search-e2e-header-locator`, `c1c1fe4`). Locally: the search spec passed 40/40 over five repeats, and the full e2e suite gave 188 passed, 8 skipped, 0 failed. After #44 merges, the next push to the tracker branch reruns #43's checks against the new `main`.
- **Continuation workflow `wf_3268ec70-6e5`** (an inline copy of `build-milestone` with resume support; all agents Sonnet):
  - The seven stage-1 items are finished **in their existing worktrees**, at most 3 at a time. Vitest runs with `VITEST_MAX_WORKERS=3` and Playwright with `--workers=2`. Each finisher reviews its snapshot against the spec, finishes the item, runs the checks, then replaces the snapshot with one real commit on `e2010f3`.
  - Then everything as `build-milestone` does it: integrate stage 1; M2c.7 (stage 2) and M2c.8 (stage 3) in fresh worktrees; the seven review lenses with two refuters each; up to 3 fix rounds. Ports, lenses and the M2c.9 `extra` and `checks` are unchanged.
- **The owner merged #43 (tracker) and #44 (search e2e fix).** `main` is `4e5de8c`. Removed the `fix-search-e2e` worktree and the `feature/search-e2e-header-locator` branch, local and remote.
- **Merged `main` into `milestone/M2c-admin-console`** (`dc710fe`), so the integration and fix rounds run with the fixed search spec. `main` brought only `search.spec.ts` and `docs/PROGRESS.md`, which no M2c branch touches. This was done before the stage-1 integration started; the finishers reset onto `e2010f3` in their own worktrees and are unaffected.
- **Stage 1 finished and integrated, green** (19:05). All seven finishers replaced their snapshots with one real commit each: `m2c/audit` `08fd363`, `m2c/chapters` `c1b4600`, `m2c/translations` `92157ca`, `m2c/sync` `d0081d4`, `m2c/lists` `9e70557`, `m2c/permissions` `aa566d5`, `m2c/registry-db` `d3c804e`. The earlier unit-test failures were overload timeouts and did not come back under the caps.
  - Fixes the finishers made: the translation editor jumped to the other language after a save, so "Mark reviewed" could review the wrong one (it now stays on the current language); the import page swapped the uploader for its "upload did not finish" card while rows were still being sent; the Progress bar had no `aria-valuenow` (one line in `components/ui/progress.tsx`, outside M2c.4's file list); the permissions matrix widened the page to 2462 px; table captions repeated their headings; overflow at 320 px. They also added the missing `admin-audit.spec.ts`. In `members.spec.ts`, one test now picks a chapter by name, because chapters now sort by English name (mock fix C6).
  - **Integration** (`bdbb8fb`, merges only, no conflicts, no fix commit): typecheck, lint, format:check pass; unit **1691/1691** (135 files), supabase 9/9; DB slot 8 **63 files, 3075 tests, PASS**, `db:gen:check`, `db:shape` 78/78, `check-migrations --band 80 --lint` ok (1 added), parity 9/9; e2e **240 passed, 8 skipped, 0 failed**.
  - Next in the run: M2c.7 (mappings), its integration, M2c.8 (roles), its integration, the seven review lenses, then up to three fix rounds.
- **Build `wf_3268ec70-6e5` finished green** (34 agents, about 4.7 hours including one usage-limit pause until 22:50; all Sonnet). HEAD **`a3e8445`**.
  - Stage 2, M2c.7 position mappings (`f7b8448`): green; integrated `ec34eaf`: unit 1738/1738, e2e 248 passed, 8 skipped, 0 failed. Notes: an extra `DeleteMappingDialog.tsx`; component tests live in the page and form tests; long role badges overflowed the phone cards (fixed).
  - Stage 3, M2c.8 roles and special assignments (`89d4cb3`): green; integrated `136e0bb`: unit 1800/1800, e2e 290 passed, 8 skipped, 0 failed (new `admin-roles.spec.ts`, `m2c-links.spec.ts`). Notes: "ended by" and the ended reason are derived from the `role.removed` audit entry (no store change, no `SCHEMA_VERSION` bump); the six API role stubs throw `NotImplementedError`; extra helper files in its folder.
  - **Review:** all 7 lenses returned; correctness, i18n-brand and sql-quality found nothing. 7 findings, all upheld: the mock's `map_position` gate ran after the exception lookup (error order differed from SQL); `removeRole` reported `lastAdmin` before the permission check (two findings); the `assign_chapter` second audit row had a different shape; the import check result, problem list and progress were not announced; the template and sample CSVs skipped the formula prefix; the mock identity key is a 64-bit hash with a fixed salt.
  - **Fix round 1** (`a3e8445`): applied all but one; the identity-key finding was partly declined (the mock is synchronous, and a random salt would change the seeded keys the parity tests pin). The limitation is written in the code and in DECISIONS.md "2026-12-14: M2c review round 1", and the M3 contract now asks for HMAC-SHA-256 with a server-side pepper. **For the owner to read.**
  - **Final checks on `a3e8445`:** typecheck, lint, format:check pass; unit **1802/1802** (142 files), supabase 9/9; DB slot 8: two resets, pgTAP **63 files, 3075 tests, PASS**, `db:gen:check`, `db:shape` 78/78, `check-migrations` ok, parity 9/9; e2e **290 passed, 8 skipped, 0 failed**.
- **Next: the orchestrator checklist** (M2c.md, "Done after the workflow"): the full check line plus `check:bundle` and the DB block with plain `--lint` on the merged tree; the keyboard pass and viewport sweep of the eight screens; the manual import pass (sample, malformed file, email column, 2 MB, `sessionStorage` scan); README; the M4 hand-over of the mock contract; DECISIONS and the owner questions; then the M2c PR. Afterwards remove the `wf_ccf0a655-039-*` worktrees (locked) and the `m2c/*` and `worktree-wf_ccf0a655-039-*` branches.
- **Follow-up to consider (outside M2c):** put the worker caps (`VITEST_MAX_WORKERS`, Playwright `--workers`) or a concurrency limit into `.claude/workflows/build-milestone.js`, so the next milestone with seven parallel builders can't overload the machine.


### 2026-12-14 (afternoon, later): M2c started

- The owner merged **#39** (vite-node 6, `668ae2b`) and **#42** (tracker). `main` is `59a3f93`.
- Removed the merged M2b worktree, the seven item worktrees and their branches (all merged into `main`, all clean). Kept `wip/m2b0-routes-nav` (reference only, never merged).
- Created `milestone/M2c-admin-console` from `main` (`59a3f93`, upstream unset) and the worktree `.claude/worktrees/milestone-M2c`; `caffeinate -is -w <claude pid>` running. `supabase/.remote-applied` does not exist.
- **Baseline on `59a3f93`: green.** typecheck, lint, format:check pass; unit **1379/1379** (107 files) and supabase **9/9**; e2e **188 passed, 8 skipped, 0 failed**; `check:bundle` clean; `db:gen:check` up to date. The first e2e run failed 194 tests at launch because #38's Playwright bump needed a new browser: `npm run e2e:install` fixed it (every machine needs it once).
- **M2c.0 running as workflow `wf_6621f678-f5b`** (all agents Sonnet): 5 read-only fact readers (routes and pins, vocabulary and holders, data layer and file APIs, seed counts, DB pins) → 4 sequential edit agents (audit vocabulary, registry wording and `lastAdmin`; translation schema split, `SCHEMA_VERSION` 9 with `BASELINE_SCHEMA_VERSION` 7, `auth/index.ts` exports; import grants with `db:gen`, band 80 tooling and a slot-8 DB run; the three widened admin route rules with their pins) → the facts written into the spec and the DECISIONS check → full checks with the DB block on slot 8, plus an adversarial review with one refuter → at most 2 fix rounds.
- **M2c.0 done, green** (`wf_6621f678-f5b`, 14 agents, about 21 minutes, all Sonnet). Commits on `milestone/M2c-admin-console`: `ba4e73d` audit vocabulary (`AUDIT_ACTIONS` 59 → 68, `ENTITY_TYPES` 16 → 18), `a545c84` "synchronisation" reworded as registry import plus the new import labels, `600d57d` `dbCore.errors.lastAdmin` wording, `4fb0adc` translation schemas split out of the sync file, `a36aab6` `SCHEMA_VERSION` 9 with `BASELINE_SCHEMA_VERSION` 7 (`src/test/baselines.ts`), `f138e85` special-assignment helpers exported from `auth/index.ts`, `453685e` `integration.read|manage` at national scope for `exec_director` and `nat_sec` (new band-00 reference migration `…000902`, generated pgTAP regenerated), `f5ea6db` band 80 and `89_registry_*` registered, `21a6137` the three widened admin route rules with their pins (`m2b-links.spec.ts` got a redirect map for `/admin`), `e1310d6` verified facts and seed counts in the spec plus the DECISIONS entry "2026-12-14: M2c.0 build", `896c065` pins for the `integration.*` holders and the sync tab (review finding, fixed).
  - Checks on `896c065`: typecheck, lint, format, `check:bundle` pass; unit **1388/1388** (108 files), supabase 9/9; e2e **188 passed, 8 skipped, 0 failed**; DB block on slot 8: pgTAP 62 files, 2991 tests, **2 expected failures** in `86_admin_registry.sql` (lines 47 and 57: "a national secretary cannot list exceptions", "reads no chapter code"), which the new national grants make untrue and which M2c.9 owns; `db:gen:check`, `db:shape`, `check-migrations --lint` ok.
  - Facts that changed the spec: 21 position mappings (not about 25); `CH_JUNIOR_STEWARD` has no seeded holder; 99 seeded audit entries; 34 members carry an imported position (35 have a DeM ID); `m2a-links.spec.ts` had no `/admin` landing expectations, `m2b-links.spec.ts` needed the redirect map; `86_admin_shapes_privs.sql` needs no edit; `db-slot.sh` already named slot 8; File APIs and `crypto.subtle` work in Vitest (no polyfill); README has no "sync" wording.
- **Owner answers (2026-12-14):** **Q15 yes**: system administrators get a notification when a checked import waits to be applied (decision 29; mock in M2c.4, SQL in M2c.9, which now also replaces `registry_import_validate`). **A bilingual volunteer** will do most translations: Administration > Translations opens for anyone holding `translation.create` or `translation.review` at national scope, including a national special assignment; chapter officers still don't get it; `/admin` opens for anyone who can open a tab (decision 30). How often the DI export will be imported, and by whom, is not known yet.
- **M2c.0 extension done, green** (`wf_1ecfcf37-21d`, 6 agents, about 9 minutes): `b1da9dc` route rule options `atNational` and `anyRoute`; Translations opens for `translation.create` or `translation.review` at national scope, `/admin` for anyone who can open a tab (tabs per role: coordinator and National Representative Roles and Translations; Executive Director and National Secretary also Registry import; National Master Councilor Translations; chairman Roles; a national `translation.create` special assignment Translations only); `d3e691c` the key `admin.notifications.importWaiting` (en, bg); `4b6e7bc` the spec (M2c.3, M2c.4, M2c.9, decisions 29 and 30, Q15, Q16) and the DECISIONS entry "2026-12-14: M2c owner answers"; `e2010f3` one stale spec line from the review. Checks: unit **1394/1394**, supabase 9/9, e2e **188/8/0**, `check:bundle` clean.
- **`M2C0_SHA` = `e2010f3823f9a577f166a23690841deb97d74ae6`**, substituted in the M2c.9 `extra` and `checks`.
- **`build-milestone` running: `wf_ccf0a655-039`** (three stages: M2c.1 to M2c.6 and M2c.9 in stage 1, M2c.7 in stage 2, M2c.8 in stage 3; portBase 4700; M2c.9 on slot 8 with `DM_SLOT_TAKEOVER=1` and the two red registry lines named in its `extra`; seven lenses: the spec's six plus M2b's `correctness`; `maxFindingsPerLens` 3; all Sonnet). Slots were down before the run.

### 2026-12-14 (afternoon): M2b merged; #39's conflict fixed

- The owner merged **#38** (Dependabot minor-and-patch group, `ad24ff9`), **#41** (tracker) and **#40** (M2b, `710b8c9`).
- **#39** (vite-node 6) then conflicted on `package-lock.json`. Dependabot rebased it by itself onto `710b8c9` (`00600dc`); no edits from us, so Dependabot keeps managing it. Its lockfile is smaller than a local `npm install` because a fresh resolve also drops `esbuild`, which only vite-node 5's nested Vite 7 needed. CI on `00600dc`: all five checks green (`e2e` 6m53s, `db` 2m21s); mergeable, waiting for the owner's approval.
- Next: the owner merges #39; then M2c (remove the M2b worktree and item branches first).

### 2026-12-13 (evening): M2b started

- The owner merged **#36** (specs with the owner's answers) and **#37** (tracker). `main` is `8c8edff`.
- Created `milestone/M2b-officer-screens` from `main` and the worktree `.claude/worktrees/milestone-M2b`; `npm ci`; `caffeinate -is -w <claude pid>` running. Docker up (10 CPUs, 8 GB). `supabase/.remote-applied` does not exist (band-00 naming applies).
- Removed the merged spec worktree and the local `docs/m2b-m2c-specs` and `docs/m2b-m2c-owner-answers` branches.
- **Baseline on `8c8edff`: green.** typecheck, lint, format:check pass; unit **1013/1013** (73 files) and supabase **9/9**; e2e **76/76**; `check:bundle` clean; `db:gen:check` up to date.
- **M2b.0 running as workflow `wf_5dff66e2-0df`** (all agents Sonnet): 5 read-only fact readers (routes, events, seed counts, search, DB) → 5 sequential edit agents, one commit each (grants with `db:gen` and a slot-8 DB run; routes, nav, i18n and audit vocabulary; obligatory-day groundwork, notification link and `SCHEMA_VERSION` 7; DB tooling; the `signInAsCustom` helper) → the facts written into the spec → full checks with the DB block on slot 8, plus an adversarial review of the M2b.0 diff with one refuter → at most 2 fix rounds.
- **Paused by the usage limit** after the fact readers and the grants commit; resumed on 2026-12-14 from the workflow cache (the interrupted routes-and-nav edit was redone; its partial copy stays on local branch `wip/m2b0-routes-nav`, reference only).
- **M2b.0 done, green** (`wf_5dff66e2-0df`, 15 agents, about 14 minutes after the resume, all Sonnet). Commits on `milestone/M2b-officer-screens`: `4a56f5c` grants (exec_director and nat_coord answer the helpdesk; nat_rep split off; one new band-00 reference migration `…000901`; generated pgTAP regenerated), `a378d5f` routes, nav and placeholder pages, `77ca61c` helpdesk audit actions, ticket entity type and labels, `8aa69c6` obligatory-day groundwork, `691a255` attendance reminder links and `SCHEMA_VERSION` 7, `3d4bbcd` DB tooling (band 70, seeds 95 and 96, tests 88), `45b3156` + `29671a0` the `signInAsCustom` helper and the `grants` render option, `f1652ad` verified facts and seed counts in the spec, `f935fb4` M3.md rows and the DECISIONS entry "2026-12-14: M2b.0 build".
  - Checks on `29671a0`: typecheck, lint, format pass; unit **1022/1022** (75 files), supabase 9/9; e2e **76/76**; `check:bundle` clean; DB block on slot 8: pgTAP **56 files, 2723 tests, PASS**, `db:gen:check`, `db:shape`, `check-migrations --lint` ok.
  - Facts that changed the spec: Help sits directly before Profile in the nav; the phone More page shows only the main and workspace groups, so **M2b.3 adds an account section** (DECISIONS 2026-12-14, item 2); the national officer and admin have 2 documents needing review and 4 posts awaiting review; ch-1 attendance sheets have 17 rows today (3 parents), 14 after the parent filter.
  - Review: 1 finding (the special-assignments path of the helper untested), confirmed and fixed.
- **`M2B0_SHA` = `f935fb41640ae4432f7b778556681300bb652627`**, substituted in the M2b.6 `extra` and `checks`.
- **`build-milestone` running: `wf_b4f10504-c1e`** (three stages, portBase 4700, M2b.6 on slot 8 with `DM_SLOT_TAKEOVER=1` in its DB block, eight lenses, `maxFindingsPerLens` 3, all Sonnet). Slots were down before the run.
- **Owner asked (2026-12-14):** add "Mark everyone not yet marked as absent" to the attendance sheet: in the M2b.4 spec and DECISIONS (`7028839`, before stage 2 started).
- **Progress at the owner's check-in:** stage 1 built and integrated cleanly (unit 1251/1251, e2e 109 passed and 0 failed); in stage 2, M2b.5 was built (its tests green), and M2b.4 and M2b.6 were building. Watch item: `e2e/search.spec.ts:124` (desktop, Tab into the header search) failed in M2b.5's worktree and on the branch without its change, but passed at the stage-1 integration, so it is probably flaky.
- **Orchestrator checklist addition (owner approved 2026-12-14): fix the ConfirmDialog submit bubbling.** `ConfirmDialog` renders a `<form>` in a portal, and React submit events bubble through the React tree to an enclosing form, so confirming Publish (and the other confirm dialogs) in `PostEditor` also runs its Save. Found by the M2b.1 builder, who guarded only the event editor. Fix: `event.stopPropagation()` in ConfirmDialog's `onSubmit`; a ConfirmDialog test (a dialog inside a form does not submit the outer form) and a PostEditor test (confirming Publish does not save). Do it after the workflow, in the milestone branch.
- **Build `wf_b4f10504-c1e` finished green** (29 agents, about 5 hours including one usage-limit pause with 6 agents re-run; all Sonnet). HEAD `42d452c`.
  - Stage 1 (M2b.1 event editor, M2b.2 helpdesk, M2b.3 search): all green; integrated with no conflicts: unit 1251/1251, e2e 109 passed.
  - Stage 2 (M2b.4 attendance, M2b.5 obligatory days, M2b.6 DB): each red only on `e2e/search.spec.ts:124` (desktop Tab into the header search), which passed at every integration (likely flaky); integrated clean: unit 1341/1341, pgTAP **62 files, 2991 tests, PASS**, `db:shape` 78/78, `check-migrations --band 70` ok (7 added).
  - Stage 3 (M2b.7 workspace): green; integrated: unit 1375/1375, e2e 184 passed, 8 skipped (single-project tests), 0 failed.
  - Review: all 8 lenses returned (authorization, privacy-minors, i18n-brand, tests and sql-quality found nothing); 5 findings, all upheld; fix round 1 applied all 5: the attendance-gap hook also requires `canViewAttendance`; an empty sheet is not a gap; the attendance and editor save bars sit above the phone bottom nav (new e2e assertion); mock `eligibleAttendees` filters RSVP and record holders too; the audit `fields` string-vs-array difference recorded as an M4 input (DECISIONS "M2b review round 1"). Final: unit 1375/1375, e2e 184/8/0, DB block green.
  - Notes to carry into the PR: SQL-vs-mock differences from M2b.6 are equivalent behaviour or M4 adapter concerns (list paging defaults, `{items,total}`, request-id replay, advisory lock on the ticket cap, avatar paths); spec counts the builders corrected (the coordinator manages 1 document needing review, not 2; ch-1 sheets have 14 rows after the parent filter).
- **Closing workflow `wf_552041a0-5fd` running:** ConfirmDialog fix and the flaky search test (milestone worktree) in parallel with a viewport, theme, language and keyboard sweep (detached worktree `.claude/worktrees/m2b-sweep` at `42d452c`), then sweep fixes, final checks with the DB block and the migration-guard negatives, and an adversarial review of the closing diff.
- **Closing workflow `wf_552041a0-5fd` finished green** (6 agents, about 22 minutes):
  - **ConfirmDialog fix** `3f30fb7`: `stopPropagation` on its submit; 4 new tests fail without it (ConfirmDialog inside a form, by click and Enter; PostEditor confirm Publish does not save, as chairman and sysadmin). No other dialog renders a form inside another form.
  - **Flaky search e2e** fixed in the test only: a race with route focus after sign-in and after the search submit. Desktop 40/40, the whole spec 5 times on both projects green.
  - **Sweep:** 1,022 page loads (7 personas × 11 routes × 320/360/390/1280 light and dark, plus bg at 360 and 1280) and a keyboard pass of every new dialog and drawer on desktop and at 390 px. 5 issues, fixed in `31aeb6d`: the Bulgarian bulk-action label overflowed the attendance page at 360 px; focus sat under the attendance save bar; a long chapter name widened the organiser select (shared Select trigger); the editor language tabs overflowed in Bulgarian; 20 px links became 24 px. Two e2e tests were added. No console errors, h1 on every page, `lang` correct.
  - **Final checks on `31aeb6d`:** unit **1379/1379**, e2e **188/8/0**, `check:bundle` clean, DB block **62 files, 2991 tests, PASS**, `db:shape` 78/78, `check-migrations --lint` ok (8 added); guard negatives: an edited applied migration fails and an unknown band fails. Adversarial review of the closing diff: no findings.
- **Docs** `4b5fc30`: README (calendar, helpdesk, workspace and search rows; the coordinator answers the helpdesk), DECISIONS "2026-12-14: M2b build", spec file names of the obligatory-day pgTAP tests.
- **PR #40 opened** (`milestone/M2b-officer-screens`, 30 commits, 213 files). The sweep worktree is removed. Next: CI on #40, the owner's review and merge; then M2c (branch from `main` after #40 merges).
- **CI on #40: all green** (`quality`, `e2e` 7m44s, `bundle`, `db` 2m36s, `db (slot copy fallback)`); mergeable, waiting for the owner's approval.
- **Owner answers (2026-12-14):** the owner sets up the production accounts with Claude's step-by-step help; who writes the legal texts is to be discussed later; the pilot starts with **national officers first** (an M6 input).

### 2026-12-13 (later): the owner's answers built into the M2b and M2c specs

- **The owner answered** the questions that change what gets built; the others keep their defaults. Recorded in both specs (questions sections) and in the DECISIONS.md entries for M2b and M2c.
  - **M2b:** each chapter chooses its own dates for the seven days; the Bulgarian names and the 15 November season start are confirmed; events get an **obligatory-day tag**, with per-chapter progress this year and a chapters overview for national staff; the **Executive Director and the National Coordinator answer helpdesk tickets** (not the National Representative, so `roles.ts` splits their shared grant set; a deviation from the imported matrix, M2b decision 22); minors in the helpdesk: name and chapter, audited (default); staff who may open the roster **search the roster**; new events default to **"all members see who replied"**.
  - **M2c:** replace sync with the CSV import (owed item ticked); the **Executive Director and the National Secretary may import**; proposed DI columns until a real file arrives; a member who leaves the registry raises an exception; thin admin lists, no overview; audit export with the warning; **read-only Roles tab for `role.read` holders**.
- **Security finding while applying the answers:** applying an import (and the "map to a position" resolution) gives roles through M3's `internal.apply_mapped_role`, which has no rank check, so a non-sysadmin importer could raise a role, their own included, with a crafted row. The owner chose: **they stage, a sysadmin applies.** New M2c item **M2c.9** (band 80, slot 8, tests `89_registry_*`) adds the `system.manage` gate in SQL; M2c.4 mirrors it in the mock.
- **The owner merged #34 (specs) and #35 (tracker) at 18:10**, before the revision was pushed, so the revision went to a new branch from `main`: **PR #36** (`docs/m2b-m2c-owner-answers`, `856d49d`, the same change as `cfa40ba` on the old branch).
- **Spec changes** (PR #36): M2b.0 gains the grant edit (with a slot-8 DB test run, because the generated parity tests change) and the obligatory-day prerequisites; M2b.6 is now slug `db` (helpdesk tables plus the event column, replaced event functions and `obligatory_day_events`; seeds `95_helpdesk`, `96_event_days`); M2c.0 gains edits (l) route guards and (m) import grants; M2c is now 9 items. M3.md's seed-gate wording is corrected (M2b question 15).
- **New question for the owner:** M2c Q15, notify sysadmins when a checked import waits to be applied (default: no).
- **New working preference:** the owner wants questions about the project now and then, at natural pauses.
- **Project answers (2026-12-13), in DECISIONS.md "Launch target, scale and contact details" (PR #36, `aac89e1`):** Phase 1 launch target **February 2027**; **50 to 150 users** in year one; **system administrators not named yet** (now an owed item); members rarely share contact details, so **every account keeps its own email and phone** (M3 open question 10 answered).
- Next: the owner merges #36 and the tracker PR, then M2b.0 and the M2b build.

### 2026-12-13 (end of session): paused, ready to continue

**State for the next session:**
- **Waiting for the owner:** specs PR **#34** (`docs/m2b-m2c-specs`, `docs/milestones/M2b.md`, `docs/milestones/M2c.md`, DECISIONS entries) and tracker PR **#35**. Both are docs only.
- **Nothing is running:** no workflow, no database stacks (`scripts/db-slot.sh down-all` done), no `caffeinate`. Local worktrees removed; the main checkout is on `docs/progress-tracker`. Local planning outputs stay in `.claude/plans/m2b-m2c/` (fact sheets, drafts, `rev_M2b.md`, `rev_M2c.md`, and the pre-review copies).
- **Ruleset 28409370** requires `quality`, `e2e`, `bundle` and `db` on `main`.

**Next steps, in order:**
1. After #34 merges: create `milestone/M2b-officer-screens` from `main` and the worktree `.claude/worktrees/milestone-M2b`; `npm ci`; baseline (typecheck, lint, format:check, test, `CI= npm run test:e2e`, `check:bundle`, `db:gen:check`).
2. **M2b.0** (spec, "Done before the workflow"): verify the listed facts and write the seed counts into the spec; the shared prerequisite edits (routes, nav and icons, route access, central i18n keys, audit actions and the `ticket` entity type, `plannedPhase` drop plus `npm run db:gen`, the `attendanceMissing` link, `SCHEMA_VERSION` 7, `check-migrations.sh` band 70, the `signInAsCustom` test helper); record `M2B0_SHA` and put it into the M2b.6 `extra` and `checks`.
3. Run `build-milestone` with the spec's args (three stages, `portBase` 4700, M2b.6 on DB slot 8, eight lenses, `maxFindingsPerLens` 3); `caffeinate -is -w <claude pid>` first; `scripts/db-slot.sh down-all` before, between the stages and after.
4. The orchestrator checklist, then the M2b PR. M2c follows after M2b merges (its M2c.0 re-verifies what M2b changed; the import item needs the owner's "OK to replace sync").

### 2026-12-13: M3 merged; `db` required; M2b and M2c specs started

- The owner merged **#32** (M3 build) and **#33** (tracker).
- **`db` is a required check** on `main` (ruleset 28409370 now requires `quality`, `e2e`, `bundle` and `db`), after `db` passed on `main` (run 49113082028; the earlier run on `6ef4186` was cancelled by the next push).
- **Cleanup:** the 8 build worktrees `wf_39a6e7b7-5c5-*`, the `milestone-M2a` and `milestone-M3` integration worktrees, and the merged local branches (`m3/*`, `worktree-wf_39a6e7b7-5c5-*`, both milestone branches) are removed. Each was checked as merged into `origin/main` and free of uncommitted files first.
- **Owner decisions (2026-12-13):** write the M2b and M2c specs with a planning workflow, as for M2a and M3; build **M2b first, then M2c** after M2b merges.
- **Planning run `wf_1cc3715f-dd1` started** (all agents Sonnet; `caffeinate -is -w <claude pid>` keeps the Mac awake):
  - 9 readers write verified fact sheets: event editor; attendance and the seven obligatory days; officer workspace; helpdesk and search; roles and special assignments; audit log and admin lists; chapters and translations; the DI-export import; shared conventions.
  - Per spec: a drafter (M2a.md structure), two critics (facts against the repo; buildability and product rules), a reviser, a verifier and a fixer.
  - Then a cross-spec consistency check and fixers.
  - Binding inputs: the ownership split (M2b: events editor, attendance, obligatory days, workspace, helpdesk incl. the answering queue, search; M2c: every `/admin/*` screen and the CSV import); the mock must match M3's database contract; helpdesk tables come with M2b (M3 deferred them).
- **Result of `wf_1cc3715f-dd1`:** 24 of 24 agents, about 4.7 hours including one usage-limit wait (reset at 19:30); outputs in `.claude/plans/m2b-m2c/` (fact sheets, drafts, revisions).
  - M2b: 7 items in 3 stages (event editor, helpdesk, search; attendance, obligatory days, helpdesk DB in band 70 on slot 8; workspace). Critics 24 findings (3 blockers, 13 major, 8 minor), all applied; the verifier left 4, fixed; cross-spec 4, fixed. 21 decisions, 17 questions.
  - M2c: 8 items in 3 stages (audit, chapters, translations, registry import, admin lists, permissions; mappings; roles). No DB item. Critics 43 findings (3 blockers, 24 major, 16 minor), all applied; the verifier left 4, fixed; cross-spec 7, fixed. 25 decisions, 14 questions plus one cross-reference.
  - Blockers the critics caught, for example: the helpdesk seed gate would have reset `dm.seeding` before the deferred audit triggers fired; `check-migrations --band 70` would have failed on M2b.0's band-00 reference migration (now `--base $M2B0_SHA`); the Bulgarian name of the Day of Comfort contradicted every seeded text.
- **My review before committing:** removed the run's proposal to change the commit trailer in `build-milestone.js` (outside both milestones); M2c.0 now only verifies the custom-grants test helper that M2b.0 creates; reconciled M2c.0's `db:gen:check` step with "no grant change"; the `.0` decision bullets now say the entries are already appended.
- **PR #34** (`docs/m2b-m2c-specs`, `e42be6d`): `docs/milestones/M2b.md`, `docs/milestones/M2c.md`, and the DECISIONS.md entries "2026-12-13: M2b Officer screens" and "2026-12-13: M2c Admin console". One docs PR for both, so the two DECISIONS.md appends do not conflict.


### 2026-12-13: M2a merged; M3 checklist done and PR #32 opened

- The owner merged **#29** (M2a) and **#31** (tracker). `16b3145` (the phone-change decision) arrived after #31 merged; it goes in with the next tracker PR.
- **M3 branch brought up to date:** merged `main` (`1c406d0`). DECISIONS.md conflicted at the end of the file: main's text was kept, and the 2026-12-13 phone-change entry follows the 2026-12-12 M2a build entry. `policy.ts`, `boundPolicy.ts` and `policy.test.ts` merged without a conflict, but typecheck and lint then failed: M3 had dropped the `Role` import that M2a's new status tests use. Fixed in `2be9c4b`.
- **Orchestrator checklist (M3.md › After the workflow), on the final branch:**
  - typecheck, lint, format:check pass; `npm test` 1013/1013 (73 files) and supabase 9/9; e2e 76/76; `check:bundle` clean; `db:gen:check` up to date; `check-migrations --base origin/main --lint` ok (71 added).
  - Slot 7: `up`, `reset` twice, `test`: **56 files, 2723 tests, PASS**; `db:shape` 68/68; `db:concurrency` pass.
  - Slots 0 and 1 side by side (acceptance 6): both PASS, 2723 tests each, ports 54322 and 55322, 34 s together.
  - `check-migrations.sh` fails on a deliberately edited applied migration; the edit was reverted.
  - All 7 review lenses returned results; all 30 agent transcripts ran on Sonnet 5.5 (the 5 `<synthetic>` entries are usage-limit stops in builders).
  - Orchestrator review: 327 functions, all `search_path=''`; 30 `tests.lint_allow` rows, each with a domain and a reason, and the anon objects expose no personal data; 24 audit-registered tables, each with its guard, and the 17 unregistered written tables are all intentional per the spec; 48 RPCs in the audited-RPC registry, and the four import and reapply RPCs are covered by the `86_admin_*` tests; fixtures fictional only.
  - **The loosened `10_privileges` test 4** now pins the complete set of 39 objects `authenticated` may read (`0d5f241`). It fails on a temporary extra grant and passes once that grant is revoked.
- Follow-ups recorded in #32: the `sync.failed` audit row has no test; the M4 items listed under Next.
- **PR #32 opened** for the M3 build. CI: `quality`, `e2e`, `bundle`, `db` (3 min 16 s) and `db (slot copy fallback)` all pass; this is the first `db` run on GitHub. Mergeable; waits for the owner.

### 2026-12-13: #28 and #30 merged; #29's conflict fixed

- The owner merged **#28** (the M3 spec and its decisions entry; the M3 build was not pushed, so none of it went in) and **#30** (tracker).
- **#29** then conflicted in `docs/DECISIONS.md`, because both sides had appended a section at the end. Merged `main` into `milestone/M2a-member-screens` (`8e71ec4`) and kept both, in date order: the M3 Supabase core entry (2026-12-02) unchanged, then the M2a build entry (2026-12-12). Nothing on `main` changed; the merge brought in only docs.
- Checks on `8e71ec4`: typecheck, lint (0 warnings) and format:check pass; **998/998 unit (71 files)**; **76/76 e2e**. CI on `8e71ec4`: `quality`, `e2e` and `bundle` pass. The PR is mergeable and waits only for the owner's approval.
- **Decided by the owner (2026-12-13):** phone changes use Supabase Auth's built-in confirmation. M2a decision 1 (30-minute codes, 5 attempts) and M3 decision 20 had disagreed; M3 decision 20 stands, and the M3 build already works that way (no SQL phone code; `sync_member_contact` copies only confirmed numbers). Recorded in DECISIONS.md on the M3 branch (`f68df38`, local, goes in with the M3 PR). For M4: set the SMS code lifetime to 30 minutes (proposed) and align the mock's phone-change rules with Supabase Auth's.
- Next: the owner merges #29. Then the M3 orchestrator checklist, merging `main` into the M3 branch, and a new M3 PR.

### 2026-12-13: M3 build finished green (recorded only; the owner paused the session)

**Run `wf_39a6e7b7-5c5`:** 25 agents, about 9.8 hours, including two usage-limit waits (resets at 2:50 and 7:50). Green; result on local `milestone/M3-supabase-core` at `946956c`, not pushed yet.
- **Stage 1 (M3.0 foundation):** green after a limit wait. The re-run builder found the first attempt's uncommitted work in its worktree, audited it, kept it and finished it. 13 pgTAP files, 381 tests. Spike findings (for the PR description):
  - CLI 3.4.0 honours `config.jsonc` and the seed glob runs in lexical order.
  - The database-only stack has `auth.users`, `auth.sessions`, `auth.refresh_tokens`, `storage.objects` and pgTAP, so no `auth.users` fallback is needed.
  - `supabase test db` runs every file in `tests/database`.
  - Session-level `set dm.seeding` works as the seed gate.
  - Three bugs found in its own migrations were fixed before the commit.
  - Limits the builder reports: two slots side by side (acceptance 6) not exercised; the last-admin PT409 is unreachable through `set_member_status` (guarded earlier); there is no persona for the executive director or a second sysadmin, so synthetic rows are used; Storage DELETE is not tested as a persona; the immutability check was verified once by hand.
- **Stage 2 (six domains):** M3.2, M3.4 and M3.5 were green in their worktrees. M3.1, M3.3 and M3.6 were red only on foundation pgTAP assertions that hard-code foundation-only lists. The stage-2 integration merged all six; it resolved `50_audit.sql` (count `>= 9` and guard triggers equal to the registry), changed `10_privileges.sql` test 4 from an exact set to a containment check (**to review**: it is looser) and regenerated `shapes.json`. Then pgTAP passed on slots 1 to 6 (52 files, 2410 tests each), and `db:concurrency` passed on slot 2.
- **Stage 3 (M3.7 integration):** green; slot 7 had 56 files, 2718 tests.
- **Review:** 7 lenses, 3 findings, all upheld:
  - `set_member_status` replay raised `invalid_transition` instead of being idempotent;
  - `onboarding_insights` k-suppression could be undone by differencing across scopes;
  - the `statusChanged` notification put a raw English status code into both languages.

  Fix round 1 applied all three. Final: the 8-slot chain passed (56 files, 2723 pgTAP tests on each slot), `db:shape` 68/68, `db:concurrency` passed, unit tests passed, e2e 12/12.
- **To check next session:** the run reports 4 empty agent results. They are most likely the attempts that the usage limit cut short (5 agents were re-run), but confirm from the journal that each of the 7 review lenses returned a result.


### 2026-12-12 (evening): M2a built and its PR opened; M3 building

**Owner actions:** merged #23, #24, #25 and #26. Opened #27 and #28 from the two milestone branches and merged #27, which took the M2a branch as pushed then (`d2c549d`: spec, M2a.0 shared edits, the first M2a DECISIONS.md entry, all green). The screens therefore come in a second M2a PR, #29. #28 (M3 spec) conflicted on DECISIONS.md (both milestones append): resolved on the M3 branch by keeping both entries, M2a first (`6c898ec`). #28 is now only waiting for approval.

**Email privacy:** the owner turned on GitHub's private email and the push block (GH007), so pushes with commits authored by the personal address are refused. The repository's git config now uses the GitHub no-reply address. The 11 unpushed M2a build commits were re-authored with `git filter-branch` on `d2c549d..HEAD` (merges kept, trees identical); the unpushed M3 merge commit was amended.

**M2a build `wf_5aba202d-e68`:** 26 agents, about 36 minutes, green.
- Stage 1 (M2a.2, M2a.3, M2a.5) and stage 2 (M2a.1, M2a.4) were all green in their worktrees; both integrations merged with no conflicts.
- Review: 6 findings, all upheld (Rituals offered to chapter uploaders, twice; parents in the directory; no "Not translated yet" note; a file error not linked to its input; contract docs). Fix round 1 applied all of them.
- Final: 993/993 unit, 56/56 e2e.

**M2a orchestrator checklist:**
- `main` merged in (`7af1856`).
- `e2e/m2a-links.spec.ts`: for each of the 7 personas, one notification link of each kind lands on a real screen. It passed 80 runs out of 80. A first version raced the member drawer: a role query for the page's h1 fails once the modal drawer hides the page, so it uses a DOM query.
- Viewport sweep (scratch script): 420 page loads, 7 personas × 6 screens × 320/360/390/1280 px × light/dark, plus Bulgarian at 360 and 1280. No horizontal scroll, no console errors, no missing h1, `lang="bg"` correct. The small-target flags were the visually hidden skip link and file input (exempt), the switches (`touch-hitbox` gives 44 px on touch screens), and the desktop table sort buttons (20 px high, within the spacing exception; phones get cards and a sort select). Screenshots checked by eye in both languages and themes.
- Keyboard pass: found two older gaps in the shared overlays. Focus went to `<body>` on close, because Radix restores focus only to its own Trigger. On phones the vaul sheets never took focus, because vaul's `autoFocus` defaults to false, so Tab walked the page underneath. Fixed with `useReturnFocus` and `autoFocus` in `ResponsiveDialog`, `SideDrawer` and `ConfirmDialog`. Unit tests fail without the fix; `e2e/dialog-focus.spec.ts` covers desktop and mobile (12/12 over 3 repeats).
- Bugs 2, 3, 6 and 9 checked against the code (ticked above). README rows updated. Seven build decisions appended to DECISIONS.md.
- Final checks: typecheck, lint, format pass; 998/998 unit; 76/76 e2e; `check:bundle` clean.
- **PR #29** opened.

**M3:** `main` merged into the branch and the DECISIONS.md conflict resolved. Baseline: typecheck, lint, format pass; 815/815 unit; 12/12 e2e. **Build `wf_39a6e7b7-5c5` started**: the recorded args with `maxFindingsPerLens: 3` and `diffBase: origin/main`, and the script from `main` (which has #24's stage stop). The CLI comes from the workspace devDependency (`npx supabase`, 3.4.0); there is no global `supabase`.

**Cleanup:** the five M2a item worktrees and branches, the merged feature branches and their worktrees.

**Paused (owner's request)** with the M3 run in stage 1. When paused, the foundation builder had uncommitted work in `.claude/worktrees/wf_39a6e7b7-5c5-1` (branch `m3/foundation`) and its database on slot 0 (`supabase_db_dmapp`). CI on #29 was still running.

**Resuming:**
1. If the session is still open: wait for the run's result, then follow the M3 orchestrator checklist (in the spec).
2. If the session was closed, the run stopped and resume from cache is not possible. Archive the foundation worktree's diff as on 2026-12-12 (morning), remove the worktree, delete `m3/foundation`, and remove the `supabase_db_dmapp` container, volume and network. Then relaunch `build-milestone` with the args saved in `.claude/plans/m2a-m3/m3-build-args.json` (local only).
3. Check CI on #29 and #30; the owner merges them. After #29 merges, merge `main` into the M3 branch (DECISIONS.md: keep both appends, M2a first).
4. The sweep and keyboard scripts used for M2a are kept in `.claude/plans/m2a-m3/*.mjs` (local only) for reuse in M2b and M2c.


### 2026-12-12: restart after the failed M3 run

**What happened to `wf_1bcaedf3-b1b`:** it hit the weekly usage limit about 22 minutes in (2026-12-02), during the foundation item. The script then started all of stage 2 and stage 3 anyway; each agent failed at once on the same limit. Nothing was integrated, and `milestone/M3-supabase-core` is unchanged at `8ef2ab5`.

**Cleanup:**
- The foundation builder's uncommitted partial work (one baseline migration, `matrix.ts`, `specialAssignments.ts`, `limits.ts`, edits to `policy.ts` and its test) is archived locally in `.claude/plans/m2a-m3/m3-foundation-partial/` for reference. The rerun starts fresh.
- Removed: worktree `wf_1bcaedf3-b1b-1`, branches `m3/foundation` and `worktree-wf_1bcaedf3-b1b-1` (no unique commits), and the run's stale Supabase container, volume and network (`*_dmapp`).

**Workflow fix, PR #24:** `build-milestone.js` now ends the run after a stage that leaves items unbuilt (it first integrates what was built), and lists `missing` and `notStarted` for the rerun.

**Owner decisions (2026-12-12):**
- Build M2a first, then M3, in sequence, to stay within the usage limit.
- Merge the Dependabot PRs before the builds, because M3.0 rewrites `package.json` and the lockfile.

**Collaborators:** `joro2404` and `gio-atp` invited with Write access.

**Lesson:** a run needs headroom in the weekly limit, not only in the 5-hour window. Each build runs alone, with `maxFindingsPerLens: 3` (the worst case is about 50 agents for M2a and 60 for M3).

**Owner merges (2026-12-12):** #20 (`ed38c14`), #21 (`53bc3d0`) and #22 (`89e9313`, TypeScript 7 despite the two-versions note). Afterwards GitHub showed #23 with a lockfile conflict (Dependabot rebased it) and #24 and #25 as out of date (no textual conflict; `main` merged into both).

**Repository public (owner's request):** after a history scan for secrets and personal data (clean, see Blockers). Ruleset 28409370 is now enforced, and the M1 to-do is done: required checks `quality`, `e2e`, `bundle`.

**M2a branch updated:** `main` merged in (`d2c549d`, pushed). Baseline after `npm ci` and `npm run e2e:install`: typecheck, lint and format pass, 815/815 unit, 12/12 e2e.

**M2a build `wf_5aba202d-e68` started** (script from `feature/build-milestone-stage-stop`, so the stage stop applies):
- Items as in the spec: stage 1 M2a.2, M2a.3, M2a.5; stage 2 M2a.1, M2a.4. Default ports from 4290; `diffBase` `origin/main`.
- Six lenses: correctness (with tests), privacy, permissions, i18n-brand (`i18n-brand-reviewer`), a11y-mobile (`a11y-mobile-reviewer`), mock-contract. At most 3 findings per lens, two refuters each.
- `caffeinate -is -w <claude pid>` keeps the Mac awake for the session.

**Flaky test fixed, PR #26:** #24's first `quality` run failed on the `ContentPages.test.tsx` timeout noted in M1 ("saves a draft, then submits it…", typing about 230 characters key by key, over 5 s on CI). A rerun passed. The fix pastes the long texts (one test still types a character); the two tests now take 0.3 s and 0.2 s. Local checks: typecheck, lint, format, 810/810 unit, 12/12 e2e. The milestone branches pick it up when `main` is next merged in.

**M3 branch:** `main` merged in (`6dc3f23`, pushed). Its baseline waits until the M2a run ends, so the extra load does not slow the builders' tests.

**Next:** M2a orchestrator checklist after the run; M3 baseline and build after M2a's run ends.

### 2026-12-02 (afternoon): #17 and #18 merged; finishing the specs

**Merges by the owner:** #17 (`aabc109`) and tracker PR #18 (`362d7e7`). Dependabot closed #11 and #14 by itself. No Dependabot PRs are open. The merged dependency worktrees and their local branches are removed. `milestone/M2a-member-screens`, `milestone/M3-supabase-core` and this tracker branch are fast-forwarded to `main` (local; the milestone branches are pushed with their specs).

**Spec finishing run `wf_12011c3c-bac`** (all agents Sonnet; `caffeinate -is -w <claude pid>` keeps the Mac awake for the run):
- The sections now live as files in `.claude/plans/m2a-m3/rev/sections/` (`core.md` with the `<!-- M3 STAGE 2 ITEMS -->` marker, the six domains, and the new `integration.md`). Agents edit them in place with targeted edits instead of rewriting whole sections.
- **M3.7 integration (stage 3)** is new. The resolver created it because `build-milestone.js` has no integrator role, so cross-domain objects need an item of their own: `chapter_summaries` (moved out of the foundation) and the whole translation-review feature (moved out of admin). It has DB slot 7 and migration band 90.
- Order: core editor and M3.7 writer → a resolutions check and a consistency check → a fixer for each section with findings → one combined re-check → a last fix round. M2a, in parallel: fix the 5 findings → re-check → fix.
- The binding inputs are in `rev/m3_shared.md` (cross-cutting decisions and stage plan), `rev/m3_core_resolutions.json`, `rev/m3_integration_resolutions.json` and `rev/m3_decisions_questions.md`.
- Of the 13 changes the domain editors left out, most belong to the core section; the resolutions check judges each one.

**Result of `wf_12011c3c-bac`** (19 agents, about 31 minutes):
- M2a: the 5 findings were fixed. The re-check found 2 more major and 2 minor problems, and all 4 were fixed:
  - notification links now map paths to routes with `matchPath` (specific patterns first), not by first segment;
  - the status actions follow the transition table (suspended rows offer Reactivate and Expel);
  - the full workflow args, with e2e kept out of `checks`;
  - `UnsavedChangesGuard` is used by M2a.2 and M2a.3 only.
- M3: the core editor applied all 38 core resolutions and the M3.7 writer created the integration section.
  - The two checks found 33 problems (7 blockers, 12 major, 14 minor), and the eight section fixers fixed them; the skips were parts that belonged to other sections.
  - The re-check found 2 minor wording problems. Three round-2 fixers lost the network (`ENOTFOUND`), so I fixed those by hand.
- My own review before committing:
  - M3 said it starts "after M2a/M2b/M2c have merged", but the roadmap says M3 depends on M1 only, so it now runs in parallel with M2a.
  - Decisions heading dated 2026-12-02; owner questions 53 and 54 put in order.
  - `portBase: 4500` for M3, because both workflows default to 4300 and run at the same time.
- **Committed:** `docs/milestones/M3.md` (3212 lines, eight items in three stages) and the M3 DECISIONS.md entry (29 decisions plus the item decisions) on `milestone/M3-supabase-core` (`8ef2ab5`). `docs/milestones/M2a.md` and the M2a DECISIONS.md entry (14 decisions) on `milestone/M2a-member-screens` (`4f35f7e`). Both branches are pushed.
- Both branches append to DECISIONS.md, so whichever PR merges second needs a one-line merge resolution.
- Baseline in the M2a worktree after `npm ci`: typecheck, lint and format pass, 810/810 unit, 12/12 e2e. Docker: 10 CPUs, 8 GB.

**M3 build `wf_1bcaedf3-b1b` started:**
- The eight items match the spec's plan table. Each `extra` starts with `export DM_SLOT=<n>` and each item's `checks` is the database block for its slot and band.
- Lenses: the five defaults, plus `rls-security` (agent type `rls-auditor`) and `sql-quality`; at most 6 findings per lens.

**M2a.0 done:** one Sonnet agent, reviewed by me. Three commits on `milestone/M2a-member-screens`, pushed:
- `4c88878`: spec facts.
  - All five facts hold: `parent.demo` has a members record; `nat_coord` lacks `member.access.manage`; `account.verify` is national only; 33 persons plus 7 demo accounts make 40, with 19 in `ch-1`. The `username` and `canContact` consumers are listed.
  - The M2a.2 per-persona descriptions were corrected to match the seeded notifications.
  - A per-persona count table was added, with message rows hidden. Visible counts: member 13, officer 12, advisor 12, national officer 12, admin 12; parent and treasurer 0.
- `26d4f33`: the shared edits.
  - `account_expelled` and `messaging_disabled`, with the matching `common.errors.*` keys.
  - `auditActions.resource.downloaded` and `resource.downloaded` in `AUDIT_ACTIONS`.
  - The account-status notification bodies no longer contain `{{reason}}`.
  - `UnsavedChangesGuard` moved to `components/common`, with its keys now `common.unsavedChanges.*`, plus 5 new tests.
  - Checks: typecheck, lint and format pass, 815/815 unit, 12/12 e2e.
- `1559fbf`: my wording fix. The activation notice now says "now" instead of "again", because first-time activations get it too.
- The M2a build was **not started**: the owner paused the session.

### 2026-12-02: #10 merged, #17 ready; paused

**Merges by the owner:** #10 (`467c160`) and tracker PR #16 (`46557ad`). The next tracker update needs a new PR.

**#17:** `main` merged in (`f1b592b`). The conflicts in `apps/member/package.json` and `package-lock.json` were resolved by taking `main`'s files and re-applying the two i18n bumps with npm. Checks: typecheck, lint, format, `check:bundle`, 810/810 unit, 12/12 e2e; CI run 46730976810 green. Waiting for the owner's merge.

**Spec revision `wf_df543253-8ef`:** finished with 9 of 10 agents, about 5.7 hours including usage-limit waits. All results are extracted to `.claude/plans/m2a-m3/rev/` (local only; the source is the run's `journal.jsonl` in session `f0fcfbf2-…`).
- **M2a:**
  - `revise_M2a.md` is the revised spec (77 KB): 17 issues accepted, 4 owner decisions (safer option taken, marked open to correction).
  - `verify_M2a.json` lists what is still to fix: 2 missing changes, 3 inconsistencies.
- **M3:**
  - `resolve_M3.json`: 35 issues accepted, 6 owner decisions, 1 rejected (the corruption artifact), plus the cross-cutting decisions, the stage plan, DECISIONS.md entries and owner questions.
  - `edit_M3_{content,events,resources,comms-audit,accounts,admin}.md` are the edited domain sections. Their `.meta.json` files list 13 resolutions not applied, with the reasons.
- **Failed:** `edit:M3:core`, because the Mac slept: the 4-hour `caffeinate` ran out before the run ended.
  - Without the core there is no assembled M3 and no `verify:M3`.
- **To continue:** run one M3 core editor on `.claude/plans/m2a-m3/out/draft_M3_core.md` with the core resolutions from `resolve_M3.json`. Then assemble with `split().join()` (never `String.replace()`) and run the M3 verifier. Workflow resume only works inside the session that started the run.
- Lesson: run `caffeinate -i -w <pid>` tied to the run, not a fixed timer.

**Next:** the owner merges #17. Then finish the M3 revision, apply the verifier findings to both specs, review them, commit them to the milestone branches and launch `build-milestone`.

### 2026-12-01: Dependabot and tracker merges; planning restarted

**Merges (all green on their own CI, merged as merge commits):**
- #8 `actions/setup-node` 4 → 7, #9 `actions/upload-artifact` 4 → 7.
- #15 the tracker PR. `delete_branch_on_merge` is off, so `docs/progress-tracker` stays; its next PR is a new one.
- #12 `@hookform/resolvers` 5 → 7, #13 `@types/node` 24 → 26. Note: `.nvmrc` still says Node 24. The types run ahead of the runtime, which only matters for config and scripts.
- CI on `main` after the last merge (`6f3abc6`): quality, e2e and bundle all pass (run 46723439649).

**Not merged:** #10, #11 and #14 fail `quality` and `e2e` with real type errors (see Blockers).

**Planning run `wf_fe614e51-52b`:** it ended as "completed" but only half done.
- 11 of 12 readers finished: all 5 M2a screens, and 6 of 7 M3 domains.
- The M3 `identity` reader timed out (one response over 10 minutes).
- The M2a draft died when the Mac slept.
- All 3 designs, 3 judges, the synthesis and the M3 draft hit the usage limit after 2 waits.
- Workflow resume only works inside the session that started the run, so it couldn't be resumed here.

**Recovery:**
- The 11 maps were extracted from the run's journal to `.claude/plans/m2a-m3/*.json` (excluded locally through `.git/info/exclude`, never committed).
- Follow-up workflow `wf_55d627f5-491` (21 agents, all Sonnet) redoes only the missing work:
  - identity in two smaller readers (core tables; permission model)
  - the foundation panel: 3 designs, 3 judges, a synthesis
  - the M2a drafter
  - the M3 core drafter plus 6 domain-item drafters (smaller answers, so no timeouts)
  - 2 critics per draft
- `caffeinate` keeps the Mac awake during the run.

**Planning follow-up `wf_55d627f5-491`:** finished, 21/21 agents, about 22 minutes.
- Foundation panel: the judges chose security-first (2 of 3), and the synthesis grafted contract-fidelity's parity tests and operability's slots and layout.
- M2a draft: 56 KB. Critics found 23 issues (6 blockers), mostly wrong permission and seed claims checked against `roles.ts` and the seed.
- M3: a core draft plus 6 item drafts, 259 KB. Critics found 42 issues (8 blockers): a default-privileges revoke that does not work, DeM-ID-based role grants, duplicate object ownership, migration ordering, a stage plan `build-milestone.js` cannot run.
- **Bug in the orchestration script:** the sections were joined with JS `replace()`, which expands `$` patterns in SQL, so the critics read a corrupted copy. The spec was reassembled with plain string replacement (`.claude/plans/m2a-m3/out/M3.assembled.md`), and issues about the corruption are discarded. Lesson: never join generated text with `String.replace()`; use `split().join()`.
- All outputs are extracted to `.claude/plans/m2a-m3/out/` (local only).

**Dependabot fixes:** #10 fixed in place, #17 opened to replace #11 and #14. Both are green on CI (runs 46727786936 and 46728268551). Locally, typecheck, lint, format, 810/810 unit, 12/12 e2e and `check:bundle` all pass. Playwright 1.65's Chromium (v1255) is now installed on this machine.

**Spec revision `wf_df543253-8ef` (running):**
- M2a: a reviser checks each issue against the code, then a verifier.
- M3: a resolver gives a verdict per issue, makes the cross-cutting decisions and a stage plan runnable by `build-milestone.js`. Then 7 section editors, then a verifier.

**Next:** review the revised specs, commit them to the milestone branches, launch `build-milestone`.

### 2026-11-30: M0 and M1 merged

**Merges:**
- #5 merged (`73ea4ba`).
- Deleting #5's branch closed #6. Recovered by restoring the branch at the same commit, reopening #6, retargeting it to `main`, and deleting the branch again. No work was lost.
- #6 merged (`f01de0b`) after a green CI run: quality, e2e and bundle.

**Lesson:** move stacked PRs to `main` *before* deleting their base branch.

**Branch protection:** the repo became private on GitHub Free, so the ruleset API returns 403 and the rules are not enforced. The owner needs to decide on Pro or a public repo.

**Collaborators:** `AleksandarYosifov` invited (Write).

**Branches:** the M2a and M3 branches were fast-forwarded to `main`, and `main` was merged into the tracker branch.

**Paused:** the planning workflow stopped at the usage limit. Resume it from the cache with `resumeFromRunId: wf_fe614e51-52b`.

### 2026-11-30: M2a and M3 started; M1 CI fix

**State of the PRs:**
- The owner reported #5 and #6 as merged, but GitHub shows both still **open**. #6 was blocked because CI's `quality` job failed.

**CI failure:**
- `.nvmrc` `24` gives CI a newer Node 24 than local (24.4.0).
- Its ICU formats date ranges as "15 – 17 October 2026", where local gives "15–17".
- The test now ignores the spacing around the dash (`edecb55` on the M1 branch).
- `e2e` and `bundle` passed on GitHub on the first run.

**Setup for parallel milestones:**
- Created branches `docs/progress-tracker`, `milestone/M2a-member-screens` and `milestone/M3-supabase-core`, plus an integration worktree per milestone.
- `build-milestone.js` now supports a workdir per milestone, a port base, stages, extra checks per item, and reviewer agent types.

**Supabase probe:**
- A database-only stack has everything M3's tests need: Postgres 17.12, `auth.users`, `auth.uid()`, `storage.objects` and pgTAP.
- `db reset` and `test db` work against it.
- Parallel stacks work with their own `project_id` and shifted ports.
- The CLI also offers an experimental "one stack per worktree" mode. Not adopted, because it is experimental.

**Running:** planning workflow `wf_fe614e51-52b` (25 agents, Sonnet):
- 5 screen readers and 7 domain readers
- 3 foundation designs, 3 judges and a synthesis
- 2 spec drafts, each critiqued by 2 critics

**Next:** finalize the specs, then launch both build workflows.

### 2026-11-30: M1 Foundation built and reviewed

**Done:**
- Workspace move to `apps/member`.
- Agent setup: CLAUDE.md, `.claude/`, and the `build-milestone` workflow.
- **Workflow `wf_5919c521-252`.** 18 agents, all Sonnet 5.5; about 13 minutes.
  - Four parallel builders (CI, headers, bundle, monitoring), each green in its own worktree. Integration merged all four with no conflicts.
  - Review lenses: correctness had 0 findings; security had 1, refuted 2/2; ci-devex had 2; tests had 1.
  - Fix round 1 applied the 3 confirmed findings: `e2e:install --with-deps`, the README script table, and Sentry init tests.
- **Orchestrator review** found that tracing spans bypassed `beforeSend`. Added `scrubSpan` as `beforeSendSpan`, with a test.
- Cleaned up the worktrees and merged item branches.
- **`main` protected** by ruleset 28409370. The owner decided to keep the repo on their account, to be the approver, and to make it private.

**Verification (orchestrator, final tree):**
- Typecheck, lint and format pass.
- Vitest: 55 files, 810/810.
- Playwright: 12/12 (desktop + mobile, under the CSP).
- `check:bundle` is clean, and its sanity mode detects the demo strings in mock builds.

**Notes:**
- `@sentry/react` is v11, which uses `dataCollection` instead of `sendDefaultPii`, and streams spans.
- Under heavy parallel load, `ContentPages.test.tsx` timed out twice in builders. It passes alone and in full runs. Watch it in CI.

**Next:** the owner merges #5, then the M1 PR. Then add the required checks to the ruleset, write the M2a and M3 specs, and run both workflows.

### 2026-11-30: M0 (feed editor branch finished)

**Done:**
- Fixed the 3 failing content tests.
- Added `e2e/content.spec.ts`.
- Applied Prettier to 2 files.
- Installed the Playwright Chromium build locally (`npm run e2e:install`).

**Verification:**
- Typecheck, lint and `prettier --check` all pass.
- Vitest: 52 files, 784/784.
- Playwright: 12/12 (desktop + mobile).

**Notes for M1:**
- Vite warns about chunks over 500 kB, from the static mock and seed imports.
- Playwright Chromium has to be installed in CI.

**Next:** PR review by the product owner, then M1 Foundation.

### 2026-11-30: Production audit and plan

**Done:**
- Audited the whole repository.
- Agreed the architecture (monorepo: Vite member app + Next.js public site + Supabase).
- Agreed the cadence (one PR per milestone) and that every agent runs on Sonnet 5.5.
- Created this file.

**Verification (working tree on `feature/feed-editor-approval`, uncommitted):**
- Typecheck: passes.
- Lint: passes.
- Unit tests: 781/784 pass. The 3 failures are all in `ContentPages.test.tsx`, where the photo "Description in English" textbox isn't found.
- Playwright: 5 smoke tests. Not run this session.

**Inventory:**
- 16 routes have real screens. 18 placeholder pages (`FeaturePlaceholder`) cover 19 more routes.
- The mock backend is far ahead of the screens: about 60 hooks have no screen yet.
- Not built at all: helpdesk, global search, ritual watermarking, public website and payments.

**Next:** M0, fixing the failing tests and opening the PR.
