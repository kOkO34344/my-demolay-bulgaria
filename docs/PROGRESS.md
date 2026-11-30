# Progress

The living tracker for taking My DeMolay Bulgaria to production. **Read this first in every session.**

It is updated:
- at the start and end of every working session
- after each workflow phase (build, integrate, review, fix)
- when a PR opens or merges
- whenever a blocker changes

Newest entries go at the top of the session log.

Working rules (agreed 2026-11-30):
- **One PR per milestone.** Nobody pushes to `main`, and the product owner approves every merge.
- **Every subagent and workflow agent runs on Sonnet 5.5** (`model: 'sonnet'`).
- Decisions go in [DECISIONS.md](DECISIONS.md) (append only). Each milestone's spec goes in `docs/milestones/M#.md`.

---

## Status

| | |
|---|---|
| Last updated | 2026-11-30 |
| Current milestone | **M1**: Foundation (spec: [milestones/M1.md](milestones/M1.md)) |
| Branch | `milestone/M1-foundation` (stacked on M0, `feature/feed-editor-approval`) |
| In flight | M0 in review (PR #5). M1: workspace move and agent setup done; `build-milestone` workflow running work items M1.1–M1.4 |
| Next | Review the workflow result, open the M1 PR, then M2a / M3 in parallel |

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
| M0 | Finish feed editor branch: fix 3 failing tests, content e2e spec, commit, PR | — | **In review** | [#5](https://github.com/kOkO34344/my-demolay-bulgaria/pull/5) |
| M1 | Foundation: monorepo, CI, branch protection, CSP/HSTS, env hardening, mock out of prod bundle, Sentry EU, CLAUDE.md + `.claude/` agents and workflows | M0 | **In progress** | |
| M2a | Screens: profile (password change), notifications page and preferences, resources and rituals, My Chapter and directory, members roster | M1 | Not started | |
| M2b | Screens: event editor, attendance sheet, seven obligatory days, officer workspace, helpdesk (domain, mock, screens), global search | M1 | Not started | |
| M2c | Admin console: roles and special assignments, audit log, chapters, translations, DI-export CSV import (replacing "sync") | M1 | Not started | |
| M3 | Supabase core: schema, generated grants, `can()`, RLS, RPCs, audit, storage, auth hooks, fixes for logic bugs 1–9, pgTAP and parity tests | M1 | Not started | |
| M4 | Supabase repositories + edge functions (codes, email, ritual watermark), e2e on local Supabase, staging live | M2a–c, M3 | Not started | |
| M5 | Public site (`apps/web`): sections, news from `public_posts`, chapters, programmes, charity, enquiry form with Turnstile, SEO | M1, M3 | Not started | |
| M6 | Launch readiness (Phase 1 gate): GDPR export and erase, retention, backups, security scan, RLS attack run, data import, cutover, testers | M4, M5 | Not started | |
| M7–M10 | Phase 2: event payments, dues and ledger, recurring donations, mass email | M6 + Stripe | Not started | |
| M11–M13 | Phase 3: library + video, messaging with moderation, alumni and donors, transparency | Phase 2 | Not started | |
| M14 | Phase 4: export from the rented app, verify, switch off | Phase 3 | Not started | |

## Current milestone checklist: M1 (full spec in [milestones/M1.md](milestones/M1.md))

- [x] M1.0 Workspace move: the app is in `apps/member`, the root `package.json` has npm workspaces, versions are unchanged, 784/784 unit and 12/12 e2e pass
- [x] M1.6 Agent setup:
  - `CLAUDE.md`
  - `.claude/settings.json` (subagent model Sonnet 5.5, worktrees from HEAD)
  - `.claude/agents/*` (Sonnet)
  - `.claude/workflows/build-milestone.js`
  - `E2E_PORT` for parallel e2e runs
- [x] M1.7 DECISIONS.md entry: production architecture
- [ ] M1.1 `ci`: GitHub Actions (quality, e2e, bundle), Dependabot, CODEOWNERS, PR template, `.nvmrc`
- [ ] M1.2 `headers`: CSP with an inline-script hash, HSTS, COOP/CORP; the same headers on `vite preview`, so e2e enforces them
- [ ] M1.3 `bundle`: demo mode off in production builds, build-time env validation, mock and seed out of `api` builds, `check:bundle`
- [ ] M1.4 `monitoring`: Sentry (EU) loaded only with a DSN, PII scrubbing, React root error hooks
- [ ] Review and fix (workflow), PROGRESS.md updated, M1 PR opened
- [ ] After M0 and M1 merge: protect `main` (PR + checks `quality`, `e2e`, `bundle`; 0 approvals until the product owner has a GitHub account)

## Done milestones

- **M0** (PR #5, in review): post editor, approval queue, photos and public sign-off. 784/784 unit, 12/12 e2e.

## Known issues to fix (from the 2026-11-30 audit)

**Production blockers (M1):**
- [ ] No CI. `main` is not branch-protected.
- [ ] No CSP or HSTS in `vercel.json`.
- [ ] No error reporting (no Sentry, no `onUncaughtError`).
- [ ] `VITE_DEMO_MODE` defaults on (`src/lib/env.ts`).
- [ ] Seed data and plaintext demo passwords ship in every bundle, through static imports in `src/data/registry.ts`, `src/data/store/db.ts`, `src/auth/AuthProvider.tsx` and `src/data/hooks/demo.ts`.
- [ ] The API layer (`src/data/api/*`) targets FastAPI REST rather than Supabase. It will be replaced in M4.

**Logic bugs to fix in the real backend (M3/M4), not port:**
1. [ ] Pre-approved invitations trust the DeM IDs the invitee types in, so a parent could link to any minor. Take the IDs from the invitation row, and enforce unique DeM IDs.
2. [ ] Rosters leak email addresses, because `username` is the email.
3. [ ] Expelled accounts can sign in.
4. [ ] RSVP capacity check is read-then-write, so events can be overbooked. Needs an atomic RPC.
5. [ ] `boundPolicy.checkAssignRole` passes `currentRole` instead of `currentRoles[]`.
6. [ ] A changed phone number in `updateOwnProfile` isn't re-verified by SMS.
7. [ ] Onboarding insights have no minimum group size, so small chapters can reveal individual minors.
8. [ ] Public `invitations.preview(token)` exposes email, names and DeM IDs.
9. [ ] 1:1 adult–minor messages exist with no audit. Hide them until Phase 3.

## Blockers and owed items

**To provision (build team; only DNS for demolay.bg exists today):**
- [ ] Supabase Pro org in Frankfurt, with staging and production projects
- [ ] Vercel Pro team with two projects (`web`, `member`)
- [ ] Resend sending domain on demolay.bg (DNS records)
- [ ] SMS provider, with a DPA
- [ ] Sentry, EU region
- [ ] Cloudflare Turnstile
- [ ] Docker Desktop running locally (needed for `npx supabase` from M3)
- Running cost estimate: €55–75 a month, against the €100 cap.

**Owed by the product owner / Executive Director:**
- [ ] Subdomain layout: demolay.bg + my.demolay.bg (recommended)
- [ ] OK to replace the "sync" engine with a CSV import of the DeMolay International export
- [ ] Signed privacy notice, terms and photo consent, with versions
- [ ] Retention windows (rejected accounts in the audit log, messages)
- [ ] DeMolay International member export, and named holders of chapter and national offices
- [ ] Crimson Pro Cyrillic fallback confirmation, and the jurisdictional logo
- [ ] Where the enquiry form sends its data
- [ ] Annual dues amounts and the Foundation Stripe account (Phase 2)
- [ ] Whether the GitHub repository stays public

---

## Session log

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
