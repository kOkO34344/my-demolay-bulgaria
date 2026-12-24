# My DeMolay Bulgaria

The bilingual (Bulgarian and English) member area of DeMolay Bulgaria. It runs on one of two backends behind the same repository interfaces: a mock in the browser with fictional demo data (the default), or Supabase. The database, its access rules and the app's Supabase adapter are built and tested on a local stack; nothing is deployed yet.

The project's direction is set by these documents:

| Document | Contents |
|---|---|
| [docs/BRIEF.md](docs/BRIEF.md) | What we are building, for whom, constraints, phases |
| [docs/ROADMAP.md](docs/ROADMAP.md) | Feature scope, parity with the rented app, build order |
| [docs/ROLES-AND-PERMISSIONS.md](docs/ROLES-AND-PERMISSIONS.md) | Member types, roles, the permission matrix |
| [docs/DESIGN-SYSTEM.md](docs/DESIGN-SYSTEM.md) | DeMolay International brand rules. Binding |
| [docs/DECISIONS.md](docs/DECISIONS.md) | What was decided and why. Append only |

The first four are imported from the original project repository and change only when the source changes. Decisions made while building go in `DECISIONS.md`.

## Status

Phase 1 (identity and content). "Backend" is the repository layer: the mock in `src/data/mock`, the Supabase adapter in `src/data/supabase` and the database in `supabase/`. "Screens" are the pages a member uses.

| Feature | Backend | Screens |
|---|---|---|
| Roles and permissions | Done: member types plus national and chapter roles (zero or more per person), special permissions with an end date, and roles that follow registry positions through mappings; enforced in `src/auth` and pinned to the matrix by `src/auth/policy.test.ts` | Done: navigation and route guards; `/admin/roles` (assign and end roles, grant and revoke special permissions; read only for holders of `role.read`, such as the Chapter Chairman and the National Coordinator), `/admin/permissions` (the permission catalogue and the role matrix) and `/admin/mappings` (which registry position gives which role) |
| Home | n/a | Done: greeting, key dates, latest news |
| Feed with approval flow | Done: draft → submitted → published, audiences national, Europe, chapter and several chapters, photos, public news page request with adult sign-off for authors under 18 | Done: feed (with a Europe filter), post page with photos, `/content` (to review, my posts, all posts) and the editor at `/content/new` and `/content/<id>/edit` |
| Calendar | Done: events with RSVP, attendance (active members only, parents never), the obligatory-day tag and its yearly progress read | Done: list with drafts tab, event, add to calendar, the editor at `/events/new` and `/events/<id>/edit`, the attendance sheet at `/events/<id>/attendance` (mark the rest absent), and the seven obligatory days with each chapter's progress and a national overview |
| Documents and rituals | Done: resources by category, with rituals restricted (national uploaders only), atomic download count, ritual downloads audited | Done: `/resources` (library by category, filters in the URL, add, edit, archive and restore for uploaders) |
| Member directory and chapter pages | Done: staff-only roster, directory without contact details, reduced chapter summaries for members | Done: `/chapter` (My Chapter, leaders, directory, chapter switcher for national roles) and `/members` (roster, member drawer, audited status changes) |
| Administration console and audit log | Done: audit log with filters and CSV export, chapters, translations with review, and the registry import of the DeMolay International member export (the Executive Officer (EO) and the National Secretary upload and check a file; only a system administrator applies it) | Done: `/admin`, with a tab for each area the person may open: members, chapters, content and events lists, roles, permissions, position mapping, translations, the audit log and the registry import |
| Profile and notifications | Done: verified phone change, password change, notification preferences (account notices cannot be switched off in the app) | Done: `/profile` (details, phone, privacy, password, consents) and `/notifications` (list, filters, preferences) |
| Signup, verification queue, consent capture | Done: email and phone codes (simulated in the demo, sent by the `signup` function with Supabase), consents with version and time, automatic checks, approve or reject with audit | Done: `/signup` and `/verification` |
| Invitations by administrators and officers | Done: link instead of email code, pre-approved when the inviter may approve accounts; with Supabase the `invitation-email` function mails the link | Done: `/invitations` and `/invite/<token>` |
| Onboarding questionnaire | Done: questions by member type, age band from date of birth, totals for planners | Done: `/onboarding` after first sign-in, Home reminder, audience panel on Events for planners |
| Beta chapter questionnaire | Done: optional answers about the person's own chapter (details, planned events, events that look wrong, anything missing), one row per person per chapter, a switch that is off by default, audited writes; the administrator reads all answers, applies a value through the chapter update and marks a chapter reviewed | Done: a Home card and `/chapter/questionnaire`, and `/admin/chapter-questionnaire` (the switch, answers per chapter side by side with the chapter, Apply, reviewed mark) |
| Dues and receipts | Done: monthly, quarterly or yearly dues from January 2027 for active members, two ledgers (current and old debts, never added together), transfers and cash recorded by Treasurers in scope, numbered receipts, card payments through Stripe's hosted page behind a switch (disabled until the owner sets it up), a daily job for charges and reminders, audited exports | Done: `/dues` and `/dues/old` (balance, charges, plan, how to pay; a parent sees a child's), `/dues/receipt/:paymentId` (printable bilingual receipt), `/treasury` (overview, members, payments journal, old debts, settings) |
| Helpdesk | Done: tickets with a thread, five open per person, audited staff reads, no ticket text in notifications or the audit log; database tables and RPCs in `supabase/` | Done: `/helpdesk` for everyone and `/helpdesk/queue` for the system administrators, the Executive Officer (EO) and the National Coordinator |
| Officer workspace | n/a (built on the existing reads) | Done: `/workspace`, cards gated by permission (review, drafts, attendance to record, accounts, invitations, documents, helpdesk) |
| Global search | n/a (composed from the existing reads) | Done: `/search` from the header and the More page: news, events, documents, and people (the roster for staff who may open it, otherwise the directory) |
| Public website | Not yet. Separate project scope; see DECISIONS.md 2026-09-22 | Not yet |

Pages that are not built yet show a "being built" placeholder.

The production stack (Next.js, Supabase in Frankfurt, Vercel, Stripe) applies to the real backend. Email goes out through the Foundation's Gmail account.

Data sources: `VITE_DATA_SOURCE=mock` (the default) selects the in-memory repositories in `src/data/mock` with the fictional demo data and demo accounts. `VITE_DATA_SOURCE=supabase` talks to a Supabase project: people sign in with their email address, access rules are enforced by the database, and files come through signed links. A `supabase` build never includes demo mode, the mock code or the seed data. Signup codes, invitation emails, resource downloads and resized profile pictures use the edge functions in `supabase/functions`; a build without `VITE_FUNCTIONS_ENABLED=true` says "not connected yet" in the first three.

## Tech stack

| Area | Tools |
|---|---|
| Framework | React 19, TypeScript, Vite |
| Routing | React Router (data router, lazy-loaded pages) |
| Data fetching / state | TanStack Query |
| UI | Tailwind CSS 4, shadcn/ui on Radix UI, lucide-react icons, Sonner toasts, Vaul drawers |
| Forms and validation | React Hook Form, Zod |
| Internationalization | i18next, react-i18next, date-fns (with time zone support) |
| PWA | vite-plugin-pwa, Workbox (installable, offline page, update prompt) |
| Testing | Vitest, Testing Library, jsdom, Playwright, axe-core |
| Code quality | ESLint (incl. jsx-a11y, react-hooks), Prettier |
| Hosting | Vercel (`vercel.json`) |

## Getting started

Requires Node 22.12 or later. The repository is an npm workspace: run commands from the root.

```sh
npm install
cp apps/member/.env.example apps/member/.env.local   # optional
npm run dev
```

Vite prints the local URL (usually http://localhost:5173).

### Environment variables

Only `VITE_*` variables reach the browser, so never put secrets in them. See `apps/member/.env.example`.

| Variable | Default | Purpose |
|---|---|---|
| `VITE_DEMO_MODE` | `true` in `npm run dev` and tests, `false` in production builds | Shows the demo login cards and the role switcher. An explicit `true` or `false` wins. Production builds without it leave the demo credentials out of the bundle. |
| `VITE_DATA_SOURCE` | `mock` | `mock` uses the in-memory repositories; `supabase` uses the Supabase project below and leaves all mock code and seed data out of the bundle. |
| `VITE_SUPABASE_URL` | empty | The Supabase API URL. Required with `VITE_DATA_SOURCE=supabase`: `https`, or plain `http` only for a local stack on `localhost` or `127.0.0.1`. |
| `VITE_SUPABASE_ANON_KEY` | empty | The project's publishable (anon) key. Required with `supabase`. A build fails on a secret or service-role key in any `VITE_*` value, and on any `VITE_*` name containing `SERVICE` or `SECRET`. |
| `VITE_CONTRACT_CHECK` | `true` in `npm run dev` and tests, `false` in production builds | Checks every database result against its contract in `supabase/contracts`; a mismatch is a console error. |
| `VITE_FUNCTIONS_ENABLED` | `false` | Calls the edge functions (signup codes, invitation emails, downloads, profile pictures). Set it to `true` only where the functions are deployed; without it signup, invitation emails and downloads say "not connected yet". |
| `VITE_MOCK_LATENCY_MS` | `250-450` | Simulated network latency for mock data, as a number or a range. `0` makes it instant. |
| `VITE_LEGAL_PRIVACY_CONTACT` / `VITE_LEGAL_YOUTH_CONTACT` | example addresses in `.env.example` | The contact addresses shown in the privacy notice and the youth-protection policy (M2i). Set the real ones in the deployment; never commit them. The youth contact falls back to the privacy contact. |
| `VITE_SENTRY_DSN` | empty | Optional Sentry DSN on an EU ingest host (`*.ingest.de.sentry.io`). Unset means no error reporting and no Sentry code loaded. Also `VITE_SENTRY_ENVIRONMENT` and `VITE_SENTRY_TRACES_SAMPLE_RATE`. |

`vite build` fails on a malformed value of any of these, and on `VITE_DEMO_MODE=true` together with `VITE_DATA_SOURCE=supabase`. `npm run check:bundle -w @demolay-bg/member` builds with `VITE_DATA_SOURCE=supabase VITE_DEMO_MODE=false` and fails if demo credentials, seed data or mock code are in the output.

### Scripts

Root scripts run in every workspace that defines them (`apps/member` and `supabase`).

| Script | Purpose |
|---|---|
| `npm run dev` | Vite dev server |
| `npm run build` | Typecheck and production build to `apps/member/dist/` |
| `npm run preview` | Serve the production build locally |
| `npm run typecheck` | Run the TypeScript compiler |
| `npm run lint` / `lint:fix` | ESLint (no warnings allowed) / auto-fix |
| `npm run format` / `format:check` | Prettier write / check |
| `npm test` | Unit and component tests (Vitest) |
| `npm run test:watch` / `test:coverage` | Vitest in watch mode / with coverage |
| `npm run test:e2e` / `test:e2e:ui` | Playwright smoke tests / with the UI runner |
| `npm run test:integration` / `test:e2e:db` | Adapter integration tests and the Playwright suite against a local full Supabase stack (see "Local Supabase stack") |
| `npm run stack:prepare` / `stack:check` | Give the fixture personas their local test password and smoke-test the stack of `DM_SLOT` |
| `npm run db:types` / `db:types:check` | Write or check `supabase/generated/database.types.ts` from a running, reset database slot |
| `npm run functions:ci` | Type check, lint and Deno tests of the edge functions |
| `npm run functions:integration` | Edge function tests against a local full Supabase stack |
| `npm run staging:inbox -- <address or phone>` | Show the newest codes staging sent to that address |
| `npm run e2e:install` | Install Chromium for Playwright, with its system libraries (`--with-deps`; needs sudo on Linux) |
| `npm run check:legal` | Check the legal texts in `apps/member/src/content/legal` (both languages, same version, no drafting marker or raw HTML); added by M2i.3 |
| `npm run check:bundle` | Build with demo mode off and fail if demo or mock code is in the output |

### Local Supabase stack

The database tests and the Supabase adapter run against local stacks in Docker, one per numbered slot, so several can run side by side. Slots 1 to 8 are database only; slots 9 to 11 also start sign-in, the REST API, storage and a mail catcher. No Supabase account is needed.

```sh
export DM_SLOT=9 DM_STACK=full
scripts/db-slot.sh up && scripts/db-slot.sh reset   # migrations and fictional test data
npm run stack:prepare                                # sign-in passwords for the test people
npm run test:integration                             # adapter against the stack
npm run test:e2e:db -- --workers=2                   # browser tests against the stack
scripts/db-slot.sh down
```

`stack:prepare` writes the stack's address and keys to `.db-slots/9/stack.env` and the test people's emails to `.db-slots/9/personas.json` (both ignored by git); their shared password is in `supabase/fixtures/e2e-credentials.json`. It works on local stacks only. The browser tests build into `dist-db-<slot>`, so they can run next to the mock suite.

## Demo accounts

These accounts exist only in the mock (`VITE_DATA_SOURCE=mock`). With Supabase there are no demo accounts and no role switcher.

Demo mode (`VITE_DEMO_MODE=true`, the default) shows sign-in cards on the login page and a role switcher in the app. All people, chapters' meeting details and content are fictional.

| Username | Password | Persona |
|---|---|---|
| `member.demo` | `Demo!Member2026` | Active member, Sofia, no role |
| `parent.demo` | `Demo!Parent2026` | Parent linked to `member.demo` |
| `officer.demo` | `Demo!Officer2026` | Chapter Secretary, Sofia |
| `advisor.demo` | `Demo!Advisor2026` | Chapter Chairman, Sofia (sees the Roles tab of Administration, read only) |
| `treasurer.demo` | `Demo!Treasurer2026` | Chapter Treasurer, Sofia |
| `national.officer.demo` | `Demo!National2026` | National Coordinator (also answers helpdesk tickets; sees the Roles tab of Administration, read only, and Translations) |
| `admin.demo` | `Demo!Admin2026` | National Representative and system administrator |

The role switcher lets any signed-in demo account act as one of these personas.

To try signup, choose "Create an account" on the login page; the email code is shown on screen (the demo confirms with the email code only; `VITE_PHONE_VERIFICATION=true` brings back the SMS code step). Sign in as `national.officer.demo` or `admin.demo` and open Account verification to approve or reject it. The seed already has two pending accounts, one of them a parent. For invitations, sign in as `officer.demo` and open Invitations; the seeded open invitation's link is `/invite/5eed1a7e000000000000000000000001` (sign out first).

For posts, sign in as `officer.demo`, open Content and write a post: it saves as a draft and is submitted for review. Sign in as `advisor.demo` to publish or return it from "To review". The seeded "Autumn hike on Vitosha" was written by a member under 18 and published by the Master Councillor, so it waits there for the advisor to approve it for the public news page.

## Project structure

```
├── apps/
│   └── member/             The member area (Vite SPA), deployed to my.demolay.bg
│       ├── e2e/            Playwright end-to-end tests on the mock
│       ├── e2e-db/         Playwright end-to-end tests on a local Supabase stack
│       ├── public/         Static assets: brand logos, images, favicon, offline page
│       ├── src/
│       │   ├── app/        Providers, query client, route table and router
│       │   ├── auth/       Auth provider, roles, permissions, policy and route guards
│       │   ├── components/ common/ (shared), layout/ (app shell), ui/ (shadcn/ui primitives)
│       │   ├── data/       hooks/ (TanStack Query), repositories/ (interfaces), supabase/ (Supabase
│       │   │               adapter), mock/ (mock backend), store/ (its database in sessionStorage)
│       │   ├── domain/     Types, Zod schemas and business rules
│       │   ├── features/   Feature pages (home, news, events, content, members, admin, ...)
│       │   ├── i18n/       Bulgarian and English translations and helpers
│       │   ├── lib/        Routes, env, theme, storage and utilities
│       │   ├── styles/     Global styles
│       │   └── test/       Test setup
│       ├── vite.config.ts, vitest.config.ts, playwright.config.ts, eslint.config.js
│       └── vercel.json     Vercel build, rewrites and security headers
├── supabase/               Migrations, access rules, contracts, test data, database tests and functions/
│                           (edge functions: email, texts, signup, invitations, files, scheduled jobs)
├── scripts/                Database slots, local stack tooling, staging and production checks
├── docs/                   Brief, roadmap, decisions and PROGRESS.md (the production tracker)
└── package.json            npm workspaces root; Prettier config is shared from here
```

Planned: `apps/web` (Next.js public website, M5) and `packages/*` (shared domain and brand code). See [docs/PROGRESS.md](docs/PROGRESS.md).

## Deployment

The member app is set up for [Vercel](https://vercel.com) with the project's Root Directory set to `apps/member`: its `vercel.json` runs `npm ci` and `npm run build`, serves `dist/`, rewrites client-side routes to `index.html`, and sets cache and security headers. The site is marked `noindex, nofollow` while it is a prototype.

### Staging

Staging is a public copy with fictional data only, for testers. It is not set up yet; [docs/STAGING.md](docs/STAGING.md) has the owner's steps in order, the settings and secrets, and what to do when a step fails. `scripts/staging.sh` runs every step (`check`, `link`, `apply`, `functions`, `secrets`, `auth-config`, `schedules`, `gate`, `status`), and the GitHub workflow `deploy-staging` does the same by hand from `main`. Merging a pull request deploys nothing.
