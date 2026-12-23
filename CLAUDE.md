# CLAUDE.md

My DeMolay Bulgaria: a bilingual (Bulgarian/English) member area and public website for DeMolay Bulgaria, being taken from prototype to production.

## Start here

1. **Read [docs/PROGRESS.md](docs/PROGRESS.md) first.** It holds the current milestone, its checklist, the blockers and the session log.
2. **Keep PROGRESS.md updated:**
   - at the start and end of each session
   - after every workflow phase (build, integrate, review, fix)
   - when a PR opens or merges
   - when a blocker changes

   Record test results and the next step.
3. The plan is milestones M0–M14. Each one has a spec in `docs/milestones/M#.md` and ships as **one PR**.
4. The live tracker is on branch `docs/progress-tracker` (its own PR), so milestones running in parallel never conflict on it. Milestone branches and workflow agents never edit `docs/PROGRESS.md`.

## Rules that are not negotiable

- **Every subagent and workflow agent runs on Sonnet 5.6.**
  - Pass `model: 'sonnet'` on every Agent call and every workflow `agent()` call.
  - `.claude/settings.json` also sets `CLAUDE_CODE_SUBAGENT_MODEL`.
- **Never push to `main`.**
  - Work on `milestone/M#-<slug>` branches (or `feature/<slug>` for small fixes) and open a PR.
  - The product owner approves every merge.
- **The brief's constraints are binding (docs/BRIEF.md › Constraints):**
  - Every user-facing string exists in both bg and en.
  - Access rules live in the database (RLS), not in screens.
  - Mobile first.
  - DeMolay International brand rules (docs/DESIGN-SYSTEM.md).
  - No member photos on public pages, and the member area is never indexed.
  - Every administrative action is audited.
  - Real member data only in production.
- **Decisions** that the brief leaves open go in [docs/DECISIONS.md](docs/DECISIONS.md) (append only, newest at the bottom), stated as "open to correction by the product owner".

## Layout

```
apps/member/   Vite + React 19 SPA (member area), React Router data router, TanStack Query
supabase/      migrations, RLS, contracts, seeds and fixtures (fictional), pgTAP tests, email templates,
               functions/ (Deno edge functions; shared code in _shared/core and _shared/deno)
scripts/       db-slot.sh (one local Supabase stack per slot), stack-prepare, type generation
docs/          BRIEF, ROADMAP, ROLES-AND-PERMISSIONS, DESIGN-SYSTEM (imported, change only with the source),
               DECISIONS (append only), PROGRESS (tracker), milestones/ (specs)
.claude/       settings, agents/ (reviewers), workflows/build-milestone.js
```

Planned:
- `apps/web`: Next.js public site, M5.
- `packages/*`: shared domain and brand code, extracted when a second consumer appears.

## Commands (run from the repo root)

```sh
npm install
npm run dev            # member app on :5173
npm run typecheck      # tsc -b in every workspace
npm run lint           # eslint, zero warnings
npm run format:check   # prettier (config at the root)
npm test               # vitest (jsdom, axe checks in component tests)
npm run test:e2e       # playwright: builds + previews on :4173, desktop + mobile projects
npm run e2e:install    # once per machine: playwright chromium

# against a local Supabase stack in Docker (slots 9 to 11; slot 8 is database only)
export DM_SLOT=9 DM_STACK=full
scripts/db-slot.sh up && scripts/db-slot.sh reset && npm run stack:prepare
npm run test:integration && npm run test:e2e:db -- --workers=2
scripts/db-slot.sh down
```

A change is done only when typecheck, lint, format:check, test and test:e2e all pass. A change to the Supabase adapter or the database also needs the stack commands.

## Member app conventions (`apps/member/src`)

- **Data layering:** screens use hooks (`data/hooks`), hooks use the `repositories` registry (`data/registry.ts`), and repositories implement the interfaces in `data/repositories`.
  - UI code must not import `data/mock`, `data/store`, `data/supabase` or the registry directly. ESLint enforces this.
  - There are two implementations: the mock (`data/mock`, the default) and Supabase (`data/supabase`). A change to one needs the same change in the other. For security, SQL is the source of truth.
- **Permissions:**
  - Gate UI with `useCan()`, `<Can>` or `usePolicy()` from `src/auth`. Never branch on role names (ESLint enforces this).
  - The matrix in `docs/ROLES-AND-PERMISSIONS.md` §4 is pinned by `src/auth/policy.test.ts`.
  - UI checks are display only; the server re-checks.
- **i18n:**
  - Each feature owns `src/i18n/fragments/<feature>.{en,bg}.json`, with one top-level key equal to the file name.
  - `src/i18n/i18n.test.ts` fails if the bg and en keys differ.
  - No hard-coded user-facing strings, including aria-labels, alt text and toasts.
- **Domain code:** `src/domain` (types, zod schemas, rules) and `src/auth/policy.ts` are pure TypeScript with no React. Keep them that way, because they will be shared with the server.
- **Tests:**
  - Each page gets a Vitest + Testing Library test, including an `axeViolations` check (`src/test`).
  - Each user flow gets a Playwright spec that asserts no console errors (see `e2e/smoke.spec.ts`).
  - Query by role and accessible name.
- **Demo accounts and personas** are listed in README.md. All seed data is fictional.

## Commits and PRs

- Commit messages: an imperative subject line, then a prose body that explains what and why.
- PR descriptions:
  - name the milestone
  - list the checks run, with their results
  - point to any DECISIONS.md entries the product owner should read
