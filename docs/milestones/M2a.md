# M2a: Member screens (profile, notifications, documents and rituals, My Chapter, members roster)

**Branch:** `milestone/M2a-member-screens`, branched from `main` (after M1). Worktree: `.claude/worktrees/milestone-M2a`. Runs in parallel with M3 (`milestone/M3-supabase-core`). M2a touches only `apps/member`, `docs/` and `.claude/`. It never touches `supabase/`.

**Goal:** replace the five remaining `FeaturePlaceholder` screens with real, bilingual, accessible, mobile-first screens, all on the mock backend and behind the existing repository interfaces:

| Id | Route | Screen |
|---|---|---|
| M2a.1 | `/profile` | Own profile, privacy, password change, consents, account info |
| M2a.2 | `/notifications` | Notification list and notification preferences |
| M2a.3 | `/resources` | Documents and rituals library, with upload/edit/archive for managers |
| M2a.4 | `/chapter` | My Chapter: details, leaders, privacy-safe directory, national chapter switcher |
| M2a.5 | `/members` | Member roster, member drawer, audited status changes |

All five routes, nav entries, route guards and `paths.*` already exist. This milestone adds **no** route, nav or guard changes. Every screen also fixes the mock bugs that sit on its path (section "Mock fixes", below), so that the Supabase milestones copy correct behaviour and not the prototype's mistakes.

The checks below must hold for every work item. Run them from the repo root:

```sh
npm run typecheck && npm run lint && npm run format:check && npm test && CI= npm run test:e2e
```

(When run through the workflow, split it: `checks` is the first four commands and `e2e` is `CI= npm run test:e2e`; see "Workflow `items` argument".)

Conventions that apply to every item (see `CLAUDE.md`, not repeated per item):
- Screens use hooks in `data/hooks`; never import `data/mock`, `data/store`, `data/api` or the registry from UI code. Gate UI with `useCan()`, `<Can>` or `usePolicy()`; never branch on role names. To decide whether a **link** is shown, use the nav's own predicate `canAccessRoute(subject, routeId)` from `@/auth` (wrapped in a small hook if none exists), never a single permission that only approximates the route rule.
- Shared building blocks are imported from where they really live: `useChapterName` from `@/components/common`, `StatusBadge`, `RoleBadge` from `@/components/common` (there is no `AccountStatusBadge`), `UnsavedChangesGuard` from `@/components/common` (moved there by M2a.0, see below), `useEntityAudit(entityType, entityId)` from `data/hooks/audit.ts`, and `paths.*` from `lib/routes.ts` (for example `paths.profile('security')`; there is no `ROUTES`).
- Every user-facing string, including aria-labels, alt text and toasts, lives in the item's own `src/i18n/fragments/<feature>.{en,bg}.json` (one top-level key equal to the file name). `src/i18n/resources.ts` loads fragments with `import.meta.glob`, so no registration edit is needed. Bulgarian must be real Bulgarian, not a literal translation.
- Mobile first (360 px): single column, touch targets of at least 44 px, no horizontal scroll. Colours come only from the design tokens (light and dark). No raw colours.
- **WCAG 2.2 AA beyond axe** (axe does not cover these, so each item checks them in its own tests):
  - Reflow: every Playwright spec asserts `document.documentElement.scrollWidth <= clientWidth` on its main screen at 390 px (the `mobile` project already is 390x844) and once at 320 px (`page.setViewportSize`).
  - Language of parts: text shown through `fieldWithFallback` in the other language gets a `lang` attribute (`en` or `bg`) on its element.
  - Authentication and redundant entry: phone-code and password inputs allow paste and password managers, with `autocomplete="one-time-code"`, `current-password`, `new-password`.
  - Status messages: toasts and inline results use `role="status"`, errors use `role="alert"`. Result counts for search and filters are announced in a live region (not only on resources).
  - Focus not obscured: in the drawer, dialogs and long forms, a focused field is never hidden behind the fixed bottom bar (`scroll-padding-bottom` or `scrollIntoView`); one Playwright check per item that opens a dialog or drawer. Show-more and filter changes keep or announce focus.
  - Not colour alone: the unread dot, status badges and "Needs review" always carry text.
- Each page has a Vitest + Testing Library test that includes an `axeViolations` check, in English and in Bulgarian (`lang: 'bg'`). Query by role and accessible name.
- Each item has one Playwright spec in its own file. It uses the `collectConsoleProblems` helper (copy the pattern from `e2e/content.spec.ts`), asserts no console errors or warnings, and runs on the `desktop` and `mobile` projects.
- UI checks are display only. The mock repository re-checks every permission, as the Supabase RLS and RPCs will.

Demo accounts (all in README.md; passwords as listed there):

| Username | Password | Persona | Seed id |
|---|---|---|---|
| `member.demo` | `Demo!Member2026` | Active member, Martin Georgiev, 17, Sofia (`ch-1`) | `u-member` |
| `parent.demo` | `Demo!Parent2026` | Parent of `u-member` (Elena Georgieva) | `u-parent` |
| `officer.demo` | `Demo!Officer2026` | Chapter Secretary (`ch_sec`), `ch-1` | `u-officer` |
| `advisor.demo` | `Demo!Advisor2026` | Chapter Chairman (`ch_chairman`), `ch-1` | `u-advisor` |
| `treasurer.demo` | `Demo!Treasurer2026` | Chapter Treasurer (`ch_treas`), `ch-1` | `u-treasurer` |
| `national.officer.demo` | `Demo!National2026` | National Coordinator (`nat_coord`), home `ch-2` | `u-national-officer` |
| `admin.demo` | `Demo!Admin2026` | National Representative + sysadmin, home `ch-3` | `u-admin` |
| `simeon.atanasov` | `Demo!Suspended2026` | Suspended member (`u-s10`, `ch-1`). Not a demo card; type it into the login form. | `u-s10` |
| `lyubomir.nedelchev` | `Demo!Pending2026` | Pending member (`u-s11`, 14, `ch-1`) | `u-s11` |

The mock database lives in `sessionStorage`, so state survives sign-out and reload within one Playwright test but not across tests.

## Done before the workflow (orchestrator)

- [ ] **M2a.0 Fast-forward the branch to `main`** and confirm the baseline is green (`npm ci` and the full check line above).
- [ ] **M2a.0 Verify the facts that the earlier readers could not settle** (record the answers at the top of the PR description):
  - `parent.demo` has a `members` record (`seed/people.ts`, member type `parent`), so `notifications.getPreferences()` works for parents. The unit test in M2a.2 pins this.
  - `nat_coord` does not hold `member.access.manage` (so `national.officer.demo` is denied at `/members`). Confirm from `auth/roles.ts` and `auth/policy.test.ts`. M2a.5 asserts it **at the repository as well** (see "Mock fixes").
  - `account.verify` is held only by national roles (`ACCOUNTS` in `auth/roles.ts`), not by `ch_sec` or `ch_chairman`. M2a.5 relies on it.
  - **Seed counts, written into the M2a.5 tests:** count the people in `seed/people.ts` and the demo accounts. Expected: `ch-1` has 14 seeded persons plus 5 demo accounts (`u-member`, `u-parent`, `u-officer`, `u-advisor`, `u-treasurer`) = **19** roster rows; everything together is 33 persons plus 7 demo accounts = **40**. Confirm and correct these numbers before M2a.5 starts.
  - The exact seeded notification counts for each persona once message notifications are hidden (see M2a.2). Write them into the M2a.2 tests.
  - `grep -rn "\.username" apps/member/src` lists every consumer of `username` (needed for M2a.5, bug 2). Also `grep -rn "canContact"` (needed for M2a.5, directory fix).
- [ ] **M2a.0 Shared prerequisite edits** (one commit on the milestone branch, before stage 1, so that no parallel item touches these shared files):
  - `src/data/errors.ts`: add `account_expelled` and `messaging_disabled` to `ForbiddenReason` and `FORBIDDEN_KEYS` (`common.errors.accountExpelled`, `common.errors.messagingDisabled`).
  - `src/i18n/en.json` and `bg.json`: add `common.errors.accountExpelled` (en: "This account cannot sign in. Contact your chapter." bg: "Този акаунт не може да влиза в системата. Свържете се с вашата обител."), `common.errors.messagingDisabled` (en: "Messaging is not available yet." bg: "Съобщенията още не са налични."), and the audit action label `auditActions.resource.downloaded` (next to `resource.created`/`updated`/`archived`/`restored`; en "Downloaded resource", bg "Изтеглен ресурс"). These are the only edits to the central language files in the milestone.
  - `src/domain/types/audit.ts`: add `resource.downloaded` to `AuditAction`. Its label is `auditActions.resource.downloaded` in `en.json`/`bg.json` (see above); nothing is added under `messages.audit.*`, which holds only summary templates.
  - `src/i18n/fragments/messages.{en,bg}.json`: change the bodies of the account status notifications (`accountSuspended`, `accountActivated`, `accountPending`, `accountExpelled`) so that they no longer contain `{{reason}}` (decision 11: the reason stays in the audit entry, it is not sent to the member).
  - Move `features/content/components/UnsavedChangesGuard.tsx` to `src/components/common/`, export it from `components/common/index.ts`, and update the import in `PostEditor.tsx`. The component uses `content.editor.unsaved.{title,description,leave,stay}`, so M2a.0 moves those four keys to the central `common.unsavedChanges.{title,description,leave,stay}` in `en.json` and `bg.json` (generic wording, not "this post"), removes them from `content.{en,bg}.json` (keeping bg/en parity), and updates the `t()` calls. No test for the guard exists today: add a small one. M2a.2 and M2a.3 use it; neither copies it.
- [ ] **M2a.0 DECISIONS.md entries** (append only, each "open to correction by the product owner"; see "Decisions this milestone records").

## Work items (built by the `build-milestone` workflow)

Items run in **two stages**. The mock repositories share `memberRepository.ts`, `services/views.ts` and the domain member types, so the item that reshapes them (M2a.5) lands first and the items that extend them (M2a.1 and M2a.4) start from the integrated result.

| Stage | Items | Why |
|---|---|---|
| 1 | M2a.2 `notifications`, M2a.3 `resources`, M2a.5 `members` | Disjoint feature folders and disjoint mock repositories. M2a.5 owns the member views, types, directory projection and policy additions. |
| 2 | M2a.1 `profile`, M2a.4 `chapter` | M2a.1 extends `MemberRepository` (phone verification) and the member store record. M2a.4 fixes `directory()`, chapter summaries and the leaders block. Both build on M2a.5's integrated types. M2a.1 and M2a.4 touch disjoint files (see the shared files table). |

Workflow `items` argument: `[{id:'M2a.2',slug:'notifications',stage:1},{id:'M2a.3',slug:'resources',stage:1},{id:'M2a.5',slug:'members',stage:1},{id:'M2a.1',slug:'profile',stage:2},{id:'M2a.4',slug:'chapter',stage:2}]`. Every agent passes `model: 'sonnet'`. The other workflow args: `milestone` `M2a`, `spec` `docs/milestones/M2a.md`, `branch` `milestone/M2a-member-screens`, `diffBase` `main`, `workdir` `.claude/worktrees/milestone-M2a`, `checks` `npm run typecheck && npm run lint && npm run format:check && npm test` (no e2e), `e2e` `CI= npm run test:e2e`. The workflow adds `E2E_PORT` itself per worktree, so e2e is never part of `checks`.

---

### M2a.2 `notifications`: notification list and preferences (stage 1)

**Route:** `/notifications` (guard `notification.read`, held by every signed-in member type, so parents also reach it). Search params: `?category=<NotificationCategory>&unread=1&tab=preferences`. The page builds its own query strings. It does **not** edit `src/lib/routes.ts`.

**Files owned** (replace the placeholder, keep the default export):
- `apps/member/src/features/notifications/pages/NotificationsPage.tsx` (thin composition) and `NotificationsPage.test.tsx`
- `apps/member/src/features/notifications/components/NotificationItem.tsx`, `NotificationList.tsx`, `NotificationFilters.tsx`, `PreferencesPanel.tsx` (+ component tests)
- `apps/member/src/features/notifications/notificationsView.ts` (+ test): pure helpers `parseCategory`, `isSafeAppPath`, `routeIdForPath` (maps a safe path to a `RouteId`: strip query and hash, then match against `ROUTE_PATTERNS` from `@/lib/routes` with react-router `matchPath`, trying the more specific patterns first (static segments before `:param` ones, longer before shorter, so `/events/new` is `eventCreate` and `/events/:id/edit` is `eventEdit`); unknown paths give `null`. Never map by first segment: `/admin/sync` must give `adminSync`, not `admin`). `notificationsView.test.ts` includes: `/admin/sync` gives `adminSync`, `/events/x/edit` gives `eventEdit`, `/content/x/edit` gives `contentEdit`, `/events/new` gives `eventCreate`
- `apps/member/src/i18n/fragments/notifications.en.json` and `notifications.bg.json` (key `notifications`)
- `apps/member/e2e/notifications.spec.ts`
- Mock: `apps/member/src/data/mock/repositories/notificationRepository.ts` and `notificationRepository.test.ts` (see "Mock fixes")

**Hooks used** (all exist in `data/hooks/notifications.ts`): `useNotifications({filter, category, limit})`, `useUnreadNotificationCount()`, `useMarkNotificationRead()`, `useMarkAllNotificationsRead()`, `useNotificationPreferences()`, `useUpdateNotificationPreferences()`. Rendering uses `useMessageFormatter()` from `@/i18n/public`, `DateTime` from `components/common/DateDisplay`, and `labelKeys.notificationCategory(cat)`. Do **not** use `useBroadcastNotification` (broadcast composing belongs to officer work). **No new permission:** the screen needs only `notification.read`, scope self. Preferences are self-service, personal and not audited (the brief's "audit every administrative action" does not apply).

**Behaviour:**
- **List:** newest first. Each row shows an unread marker that does not rely on colour (a dot plus `sr-only` "Unread" text, and semibold weight), the localized title and body, and a relative `DateTime`. Clicking or pressing Enter marks the row read (optimistic; the bell badge and the More-page badge update) and then navigates to `link.to`. Rows without a link only mark read.
- **Links:** `link.to` renders through React Router `<Link>` only when `isSafeAppPath(link.to)` is true (starts with a single `/`, not `//`, no scheme) **and** the route's access rule passes for the signed-in subject (`canAccessRoute(subject, routeIdForPath(link.to))`). Otherwise the row is plain text (no link, no permission-denied landing). Example: a `/members?member=u-s11` notification shown to `national.officer.demo` (not seeded for that persona, so the test inserts one) is text, not a link.
- **Filters:** a `SegmentedFilter` All/Unread and a category select (the 7 categories), both in the URL with `replace: true`. A filter with no matches shows the filtered empty state with "Clear filters". A user with no notifications at all shows the "You're all caught up" state.
- **Show more:** the repository only has `limit`. The page requests `limit` in steps of 20 ("Show more") and does not change the interface.
- **Mark all as read:** disabled when the unread count is 0, shows a toast on success, and uses `errorMessageKey(error)` for failures. It marks everything, not the filtered subset, and the label says so.
- **Preferences tab** (`?tab=preferences`; tabs on mobile through `ResponsiveTabs`): per category in-app and email switches (`Switch` + label, stacked cards on mobile), and the digest select (`off`/`daily`/`weekly`, labels `digest.*`). Save sends the **whole** object (the repository is a whole-object update), then toast; Reset discards edits; `UnsavedChangesGuard` (from `@/components/common`) on dirty state. A visible notice says "No real emails are sent in this prototype". The page never asks for browser push permission and never shows or edits an email address. The `account` category's in-app switch is locked on with an explanation (security notices must not be silenced; enforced by the repository, see below).
- **Bug 9 (hidden):** notifications about 1:1 messages (`n.link?.entityType === 'message'`; `Notification` has no top-level `entityType`) never appear on this page, the bell or the badges (fixed once in the repository, see "Mock fixes"). No actor names, no avatars.

**Per persona:**
- `member.demo`: sees the seeded notifications newest first, with the unread ones marked. Filters Unread + Events, opens the `ev-ch1-installation` notification (lands on `/events/ev-ch1-installation`, badge drops by one), "Mark all as read" brings the badge to 0. Preferences: switches email off for Announcements, sets digest to Daily, saves, reloads, values persist. The "new sign-in" notification links to `/profile#security`.
- `officer.demo`: sees `approvals` notifications (a post returned for changes, `ann-ch1-returned-bowling`, linking to `/content/ann-ch1-returned-bowling/edit`, and a post published) and `attendanceMissing`. Every link is shown as a link only if the officer may open its route.
- `advisor.demo`: two post review requests (`/content/<id>/edit`), approvals about pending `u-s11` (link `/members?member=u-s11`; route allowed, the real screen arrives with M2a.5) and the chapter notifications.
- `admin.demo`: system and sync notifications. Links to `/admin/sync`, `/admin/permissions`, `/admin/mappings` (and `/admin/translations`, `/admin/chapters`) resolve to registered routes (placeholders until M2c); each is a link only if the persona may open it, otherwise text. `national.officer.demo` has no admin links: a post review request (`/content/<id>/edit`), event, resource and account notifications.
- `parent.demo`, `treasurer.demo`: no seeded notifications, so they get the empty state and a working preferences tab. (A seed row for the parent is optional and only allowed if `seed.test.ts` is updated deliberately; the default is to leave the seed unchanged.)
- **Verified seeded counts (M2a.0; message-type notifications hidden). Tests pin these numbers.** Visible = rows the page and list return; unread = the bell and More-page badge. For comparison, the unfixed repository counts the hidden message row too (member 14/6, officer 13/6, advisor 13/6, national officer 13/5, admin 13/6 as total/unread).

  | Persona | Visible rows | Visible unread | Hidden message rows (of which unread) |
  |---|---|---|---|
  | `member.demo` (`u-member`) | 13 | 5 (2 of them in `events`) | 1 (1) |
  | `officer.demo` (`u-officer`) | 12 | 5 | 1 (1) |
  | `advisor.demo` (`u-advisor`) | 12 | 6 | 1 (0) |
  | `national.officer.demo` (`u-national-officer`) | 12 | 4 | 1 (1) |
  | `admin.demo` (`u-admin`) | 12 | 5 | 1 (1) |
  | `parent.demo`, `treasurer.demo` | 0 | 0 | 0 |

- A seeded "quiet" profile (all email off, digest off) loads non-default values into the form.

**Acceptance criteria:**
1. `/notifications` renders for every persona with no console errors, with a list skeleton while loading and an `ErrorState` with retry on failure.
2. Unread is conveyed by text and weight, not colour alone. The filters combine, are in the URL, and survive reload.
3. Row click marks read and navigates (optimistic; bell and More-page badges agree). Unsafe links (`//evil`, `javascript:`, `http://...`) and links to routes the persona may not open render as text.
4. "Mark all as read" is disabled at 0 unread and the count updates everywhere.
5. Preferences load, save as one validated update, persist across reload and sign-out/sign-in, and Reset restores them. `parent.demo` can reach and save them. Locked `account` in-app cannot be switched off, in the UI or through the repository.
6. No message-type notification appears on the page, the bell popover or any badge, and a user whose newest items are all messages still gets a full page of visible rows.
7. **Every seeded notification link resolves to a registered route (`routeIdForPath` is non-null). The persona gets a link only if `canAccessRoute` passes, otherwise plain text. The test asserts both outcomes against `ROUTE_ACCESS` for each persona.** Cross-screen landing (members, chapter, resources, profile anchors) is tested in the orchestrator's integration spec `apps/member/e2e/m2a-links.spec.ts`, not here.
8. Everything is bilingual, with i18n key parity. No edits to `routes.ts`, `routeAccess.ts`, `lib/routes.ts`, `en.json`, `bg.json`, `NotificationBell.tsx`, `MorePage.tsx` or any other feature's files.

**Unit tests (Vitest + Testing Library + axe):**
- `NotificationsPage.test.tsx`: `member.demo` list newest first with the exact unread count from the verified seed (see the orchestrator check); `?unread=1`; `?category=events`; combined filter with no results offers "Clear filters"; clicking a row calls `markRead`, drops the unread state, decrements the count and links to `/events/ev-ch1-installation`; "Mark all as read" then disabled; `parent` and `treasurer` get the empty state and a working preferences panel; `national.officer.demo` gets text, not a link, for an inserted `/members?member=u-s11` notification (none is seeded for that persona); Bulgarian render; axe in English and Bulgarian.
- `PreferencesPanel` test: toggles in-app and email, changes digest, Save spies `repositories.notifications.updatePreferences` and receives the full object, persisted values re-render, Reset restores, `account` in-app locked, the "quiet" persona loads email-off values.
- `notificationsView.test.ts`: `isSafeAppPath('/news/a-1')` is true; `'//evil'`, `'javascript:alert(1)'`, `'https://x.test'`, `''` are false; `parseCategory` rejects unknown values; `routeIdForPath` maps every seeded `link.to` to a registered route.
- `notificationRepository.test.ts` (extend): list and `unreadCount` omit message-type notifications; a user whose newest items are all messages still gets `limit` visible rows (the filter runs before the `limit` slice); `markAllRead` leaves hidden rows unchanged; `updatePreferences` with `account.inApp = false` throws `ValidationError`; marking a foreign id still throws `NotFoundError`; `getPreferences` works for `u-parent`.

**E2E `apps/member/e2e/notifications.spec.ts`:**
1. `member.demo`: open Notifications from the More page or sidebar, check the unread count, open the installation notification and land on `/events/ev-ch1-installation` with the badge down by one; "Mark all as read" removes the badge; switch to Bulgarian and see the category names translated.
2. Same spec: open `/notifications?tab=preferences`, turn email off for Announcements, set digest to Daily, Save, reload, values persist.
3. `officer.demo`: an approvals notification links into `/content/...`.
4. `parent.demo`: empty state, and preferences work.
5. No console errors or warnings in any step; no horizontal scroll at 390 and 320 px.

---

### M2a.3 `resources`: documents and rituals (stage 1)

**Route:** `/resources` (guard `resource.read`). Query params: `?category=&q=&language=&scope=&archived=1`. The page builds the extra params itself (it does not widen `paths.resources`). No detail route: create and edit open in a `ResponsiveDialog`. This also keeps the existing notification links `/resources?q=<English title>` working.

**Files owned:**
- `apps/member/src/features/resources/pages/ResourcesPage.tsx` (replace the placeholder, keep the default export) and `ResourcesPage.test.tsx`
- `apps/member/src/features/resources/components/ResourceCard.tsx`, `ResourceFilters.tsx`, `ResourceFormDialog.tsx` (+ tests)
- `apps/member/src/features/resources/resourceForm.ts` (+ test): defaults, `ResourceView` to `ResourceInput` mapping, file extension to `FileType`
- `apps/member/src/i18n/fragments/resources.en.json` and `resources.bg.json`
- `apps/member/e2e/resources.spec.ts`
- Mock: `apps/member/src/data/mock/repositories/resourceRepository.ts` and `resourceRepository.test.ts`. The `resource.downloaded` audit action and its labels are added by M2a.0, not here.

**Hooks used** (`data/hooks/resources.ts`): `useResources(query)`, `useCreateResource()`, `useUpdateResource()`, `useArchiveResource()`, `useRestoreResource()`, `useSimulateDownload()`; `useChapters()` for the chapter choice. **Permissions:** `resource.read` for the route; `ritual.read` (through `canViewResource`) for the rituals category; `resource.upload` (`canUploadResource(subject, chapterId)`) for Add; `canManageResource(subject, resource, 'update' | 'archive')` per row; `resource.archive` for the Show archived switch; `translation.review` only decides the translation status, it is not a UI gate. Visibility comes from the repository's `canViewResource` and is never re-derived from role names.

**Behaviour:**
- **Library:** resources grouped by category in `RESOURCE_CATEGORIES` order with an `h2` per group (`resourceCategories.*`), Rituals last with a "Restricted" badge and a note that real downloads will be watermarked per reader (M4). The card shows localized title and description (with `fieldWithFallback`), category, language, scope, version, size and type, updated date, download count, and badges (Leadership only, Restricted, Archived, and "Needs review" only for managers). The uploader is shown by display name only: **no avatar, no email**, no link to a profile.
- **Filters** in the URL: search (matches title, description in both locales, and file name; case-insensitive for Cyrillic), category, language, scope (all/national/chapter), and a "Show archived" switch rendered only when `can('resource.archive')`. An `sr-only` live region announces the result count. A `?q=` for a title the reader cannot see shows the filtered empty state, never an error.
- **Download:** `useSimulateDownload`. A toast says it is a demo and nothing was transferred. The page never fetches a file. For rituals, the dialog and toast show "Watermarked for <reader's display name> (demo)". The button label includes the file name and size for screen readers.
- **Manage:** Add (when `canUploadResource`), Edit (disabled for archived rows; restore first), Archive/Restore through `ConfirmDialog`. The form validates with `resourceInputSchema`, has bilingual title and description fields, a file picker that reads **only name, size and extension**, never the bytes, and a chapter choice limited to chapters where `canUploadResource(subject, chapterId)` holds. `UnsavedChangesGuard` (from `@/components/common`) on dirty state, `applyServerErrors` for server errors. A hint warns managers not to put a minor's name in a file name.

**Per persona:**
- `member.demo`: sees national resources plus the `ch-1` ones (`res-ch1-welcome-pack`, `res-ch1-term-calendar`, `res-ch1-attendance-sheet`), and `res-ritual-initiatory` under Rituals. Does **not** see `res-minutes-template`, `res-youth-protection`, `res-advisor-training` (leadership) or archived `res-officer-handbook-2024`. No Add, Edit or Archive controls; no Show archived switch. Searches `принципа` (finds `res-seven-virtues`), filters Forms (three results), downloads (toast, count +1). Searching `welcome` returns exactly the ids that the verified seed gives (title, description and file name all match; the test pins the id list).
- `parent.demo`: same visibility as the member, including rituals; read and download only.
- `officer.demo` (Chapter Secretary): also sees the three leadership resources; Add offers only Sveta Sofia (no National); edits and archives `ch-1` resources only; has no manage buttons on national ones such as `res-welcome-guide`. Creating a resource writes `resource.created` and sends the `ch-1` members a `resources` notification linking to `/resources?q=<title>`.
- `advisor.demo` (Chapter Chairman): same as the secretary, chapter scope.
- `treasurer.demo`: read only, and does **not** see the leadership resources (visibility is permission based, not title based). A test pins this.
- `national.officer.demo` (`nat_coord`): Add offers National only; no Edit on `res-ch1-welcome-pack`.
- `admin.demo`: everything; "Show archived" reveals `res-officer-handbook-2024` (212 downloads) with Restore; edits clear the "Needs review" badge on the two seeded `needs_review` items.

**Acceptance criteria:**
1. `/resources` renders for every persona with category groups, skeleton, error state with retry, and no console errors.
2. Visibility matches the repository exactly (see the persona list). The Show archived switch is absent for readers without `resource.archive`.
3. Search, category, language and scope combine, live in the URL, and have filtered and unfiltered empty states. `/resources?q=<title>` from a notification shows that resource.
4. Download is simulated, never fetches anything, increments the count after refetch, and rituals show the "watermarked for" line.
5. Add, Edit, Archive and Restore appear only per policy and per row, work end to end, show localized validation errors, and refresh the list. Audit entries and the chapter notification are created (asserted at repository level).
6. No avatar, email or username anywhere on the screen. No member photos.
7. Bilingual with i18n parity; axe clean in light and dark, English and Bulgarian; mobile cards at 360 px. No edits to `routes.ts`, `routeAccess.ts`, `lib/routes.ts`, nav, `en.json`, `bg.json` or `README.md` (the README screen-status row is updated by the orchestrator at the end).

**Unit tests:**
- `ResourcesPage.test.tsx` (`renderWithProviders({route, path, persona, lang})`): per-persona visibility lists as above (member, parent, officer, treasurer, national coordinator, admin); no manage controls for member, parent, treasurer; the Add form chapter options per persona (officer: Sofia; coordinator: National only; admin: all); category `forms`; language `bg` includes `both`; scope `chapter`; search `принципа`, `ПРИНЦИПА` (Cyrillic capitals) and `Welcome` (cross-locale, exact id list); `?q=` pre-fills the search box; download calls `simulateDownload` with no `fetch` (spy) and the count increments; create (empty titles and version `1.x` show errors, a valid form adds the item), update, archive with `ConfirmDialog`, and admin restore; Bulgarian render; axe for member and officer in both languages.
- `resourceForm.test.ts`: extension mapping (unknown extension is a validation error), round trip, trimming, rejects names with path separators.
- `resourceRepository.test.ts` (extend): the download counter is incremented through an updater function that re-reads the row inside `db.transaction` (assert that shape, for example by spying that `db.update` receives a function or that the read happens inside the transaction; a "N parallel downloads add N" test alone is vacuous in the synchronous mock and may be added only as a smoke test); a ritual download writes one `resource.downloaded` audit entry and returns `watermarkedFor`; update of an archived resource is rejected with `invalid_transition`; a chapter officer cannot create or re-categorise a resource into `rituals`; `NotFoundError` (not Forbidden) for a leadership resource requested by a member.

**E2E `apps/member/e2e/resources.spec.ts`:**
1. `member.demo`: open Resources, see category headings and the Restricted Rituals group, search `welcome`, download one (toast shown), no Add button.
2. `officer.demo`: add a `ch-1` Meetings document (language both, English and Bulgarian titles, version 1.0), see it in the list, edit the version to 1.1, archive it, restore it through Show archived.
3. Sign back in as `member.demo`: the "New resource" notification link opens `/resources?q=...` and shows the item.
4. `parent.demo`: sees rituals, no manage controls.
5. Deep link `/resources?category=forms&q=attendance` shows the attendance sheet; switching to Bulgarian keeps the filters.
6. Signed-out visit redirects to `/login?redirect=%2Fresources`.
7. No horizontal scroll at 390 and 320 px; focus not hidden behind the bottom bar in the form dialog.

---

### M2a.5 `members`: roster, member drawer and status changes (stage 1)

**Route:** `/members` (guard `member.access.manage`). Search params: `?q=&status=&role=&memberType=&chapter=&page=&member=<userId>`. The drawer's open state is `?member=` so Back closes it and the seeded notification links work. (The brief's "roster" is this screen; the privacy-safe directory is on M2a.4.) The roster page size is **25** (passed explicitly by the page).

**Files owned:**
- `apps/member/src/features/members/pages/MemberManagementPage.tsx` (replace the placeholder, keep the default export) and `MemberManagementPage.test.tsx`
- `apps/member/src/features/members/components/MemberRoster.tsx`, `MemberDrawer.tsx`, `MemberStatusDialog.tsx`, `MemberFilters.tsx` (+ tests)
- `apps/member/src/features/members/memberQuery.ts` (+ test): URL state parse and serialise
- `apps/member/src/i18n/fragments/members.en.json` and `members.bg.json`
- `apps/member/e2e/members.spec.ts`
- Domain and policy (additive): `apps/member/src/domain/rules/memberStatus.ts` + `memberStatus.test.ts`; `apps/member/src/auth/policy.ts` + `boundPolicy.ts` (`canChangeMemberStatus`) + a new `describe` block in `policy.test.ts`; `apps/member/src/domain/types/members.ts` and `domain/schemas/members.ts` (username, status schema, reason cap, **removal of `canContact`** from `DirectoryEntry`); `apps/member/src/domain/rules/directory.ts` + `directory.test.ts` (remove `canContact` from `DIRECTORY_ENTRY_FIELDS` and `toDirectoryEntry`)
- Contract doc comments: `apps/member/src/data/repositories/memberRepository.ts` (interface; comments only in this item: `list`/`get` need `member.access.manage`, `sendMessage` and `listMyMessages` are disabled; M2a.1 later adds methods to the same file)
- Mock: `data/mock/services/views.ts`, `data/mock/repositories/memberRepository.ts` (+ the existing `memberRepository.test.ts`), `data/mock/repositories/authRepository.ts` (+ test), `data/mock/repositories/auditRepository.ts` (+ test, `member` entity case)
- Not in this item: `data/errors.ts`, `en.json`, `bg.json` and the messages/auth fragments (all done by M2a.0).

**Hooks used:** `useMembers(query)`, `useMember(userId)`, `useSetMemberStatus()`, `useChapters()`, `useChapterName()` (from `@/components/common`), `useEntityAudit('member', userId)` (history section, enabled by the audit fix below). **Permissions:** route `member.access.manage`; `canViewMemberPrivateFields` decides the private block (the UI renders it only when `detail.private !== null`); `canManageMember` and the new shared `canChangeMemberStatus(subject, member, assignments, nextStatus)` decide each status button; `canVerifyAccount` (needs `account.verify`, held only by national roles) decides the verification link; `canInvite` shows "Invite someone" (link to `/invitations`).

**Behaviour:**
- **Roster:** `DataTable` (cards on mobile), paginated (25 per page), with search (name and imported position only, **never username or email**), filters for status, member type, role and (for multi-chapter viewers) chapter, all in the URL. Localized names, `StatusBadge`, role badge, last sign-in, joined date. Avatars are shown only when the repository returns one (it returns `null` for members without photo consent, see "Mock fixes"); otherwise initials. States: loading, empty, filtered-empty, error. Sorting is client-side per page (the repository has no sort parameter).
- **Drawer** (`SideDrawer`, `?member=`): profile, status, role assignments with scope, special assignments, imported position, linked members **by name only** (never an editable DeM ID), last sign-in, joined date, status history from the audit log. The private block (email, phone, birth date, address, consents) only when `detail.private` is present; otherwise a "Contact details are hidden" notice. Username is never shown. An unreadable or out-of-scope `?member=` shows the not-found state (the repository throws `NotFoundError`; nothing about the person's existence leaks).
- **Pending accounts:** for a pending row (`u-s11`), holders of `account.verify` (here `admin.demo`) see "Open verification" (link to `/verification`) and Activate. Everyone else (chapter staff) sees no status action and a "Waiting for national verification" notice.
- **Status actions:** Suspend and Expel (for active), Reactivate and Expel (for suspended), Reactivate (for expelled, only when `canChangeMemberStatus` allows it, i.e. national scope), Activate (for pending, `account.verify` only), matching the transition table in "Mock fixes"; shown only when the shared predicate allows them (rank rule, self action, scope). Each opens a `ConfirmDialog` with a required reason (5 to 300 characters, inline validation). The dialog states that the reason is recorded in the audit log and visible to chapter staff and auditors, **not sent to the member**, and warns not to include health, family or other personal details and not to name other minors. A unit test asserts that a suspended row offers both Reactivate and Expel to the chairman, and that an expelled row shows no action to chapter staff. Success: toast, list and drawer refresh, audit entry `member.status_changed`, notification to the member with generic text (no reason). Suspend and expel end every role assignment and also every **special assignment**, so the drawer is consistent.
- **No messaging controls anywhere** (bug 9).

**Per persona:**
- `officer.demo`: only `ch-1` rows: the 14 seeded `ch-1` persons (`u-s01`..`u-s12`, parents `u-par1` and `u-par2`) plus the five `ch-1` demo accounts = 19 (numbers confirmed by M2a.0). Opens `u-s10` Simeon Atanasov (suspended, 19): private block visible, can Reactivate with a reason. Cannot suspend `u-advisor` or `u-treasurer` (rank), and no buttons on own row. The pending row `u-s11` shows no action and the "Waiting for national verification" notice.
- `advisor.demo`: same scope; can suspend the Chapter Secretary `u-officer` (rank 5 over 3), which ends that role and notifies them; can expel `u-s05` Plamen Todorov (15). Opening the seeded link `/members?member=u-s11` shows the pending drawer with the notice and no action.
- `admin.demo`: all five chapters (40 rows, so two pages of 25), chapter filter, `u-p06` Tsvetan Bonev (`ch-2`, suspended), and `u-s11` (pending, `ch-1`). Holds `account.verify`: sees "Open verification" (preferred) and Activate.
- `national.officer.demo`, `treasurer.demo`, `member.demo`, `parent.demo`: permission-denied page and no nav item at route level, **and the repository refuses them** (`list` throws `ForbiddenError`, `get` of another member throws `NotFoundError`; see "Mock fixes"). This includes `national.officer.demo` although `nat_coord` holds `chapter.directory.read` nationally.
- `u-par1` Daniela Koleva shows the linked child Nikola Marinov as a name chip, never as an editable DeM ID.

**Acceptance criteria:**
1. `/members` is reachable only with `member.access.manage`, and the repository enforces the same (see "Mock fixes"). Chapter staff never receive another chapter's rows and `?member=u-p06` as `officer.demo` shows the not-found state.
2. Roster search, filters and pagination work and are in the URL. Names and badges are localized.
3. The drawer opens from `?member=`, including from the seeded links `/members?member=u-s11`, `u-s10` and `u-s07`.
4. Status actions follow the shared rank rule and transition table; invalid combinations are not offered in the UI and are rejected by the repository with a localized error.
5. **Bug 2:** no `username` or email in any roster response or non-private detail, and none in the DOM or in the search haystack. Searching `example.org` or a username finds nobody.
6. **Bug 3:** an expelled account cannot sign in, and a session that is open when the account is expelled stops working on the next call (see "Mock fixes").
7. Every status change is audited and notified (without the reason); the reason is mandatory, 5 to 300 characters.
8. The roster and drawer show no avatar for members without photo consent.
9. Bilingual, i18n parity, axe clean for the roster and the open drawer at phone and desktop widths, dialogs and drawer trap and restore focus, focused fields not hidden behind the bottom bar.

**Unit tests:**
- `MemberManagementPage.test.tsx`: the officer sees only `ch-1` rows (assert every row's `chapterId` is `ch-1`, `u-p06` is absent, and the total equals the verified number, 19) and not Tsvetan Bonev; the admin sees the chapter filter and `u-p06`, a total of 40, and pagination across two pages (admin only); coordinator, treasurer, member and parent are denied by the route guard; `?member=u-s11` opens the drawer (admin: verification link and Activate; officer and advisor: notice and no action); `?member=u-p06` as officer shows not-found; the private block is hidden when `detail.private` is null; searching `example.org` and a username returns nothing (bug 2); the chairman suspends a member with a reason (toast, badge, audit entry); the secretary has no button for `u-treasurer`; no button on one's own row; Bulgarian render; axe on the roster and the open drawer.
- `memberRepository.test.ts` (extend, and **update the existing roster tests** that assumed the broader read): `list` throws `ForbiddenError` for `u-treasurer`, `u-national-officer`, `u-member`, `u-parent`; `get('u-s10')` throws `NotFoundError` for the same four; `u-officer` and `u-advisor` list only `ch-1`; `admin` lists all; own `get` still works; list and non-private detail contain no `username`; expel ends role and special assignments and notifies without the reason; transition rejections; `ch_sec` cannot suspend `u-treasurer`, `ch_chairman` can suspend `u-officer`; self action refused; out-of-scope `get` throws `NotFoundError`; `sendMessage` throws `ForbiddenError('messaging_disabled')` and `listMyMessages()` returns `[]` for everyone (replace the existing inbox tests); `list` and `directoryEntryFor` return `avatarUrl: null` for `u-s08` and `u-t03` (no photo consent); no directory entry has a `canContact` key (replace the two `canContact` assertions at the top of the file).
- `authRepository.test.ts` (extend): login as an expelled user fails with `account_expelled`, no session is created and no `auth.login` audit entry is written; suspended and pending still fail; a signed-in member whose status becomes `expelled` (or `suspended`) gets `getSession() === null` and `UnauthorizedError('session_expired')` from the next repository call (this already holds through `currentSubject`/`getSession`; the test pins it).
- `domain/rules/memberStatus.test.ts`: the full transition table, including `pending` to `active` only with `account.verify` and `pending` to `suspended`/`expelled` rejected. `domain/rules/directory.test.ts`: updated for the whitelist without `canContact`. `policy.test.ts`: `canChangeMemberStatus` for secretary, chairman, `nat_rep`, sysadmin, and a **multi-role** subject (uses the roles array, as bug 5 needs).
- `auditRepository.test.ts`: the `member` entity case is `canManageMember(subject, memberRecord)`. A chapter secretary reads the `member` history of a member of their own chapter and not of `u-p06`; a plain member reads no member history.

**E2E `apps/member/e2e/members.spec.ts`:**
1. `advisor.demo` opens `/members`, searches `Simeon`, opens the drawer, **expels** him (suspended to expelled) with a reason, sees the Expelled badge. Sign out. Signing in as `simeon.atanasov` / `Demo!Suspended2026` is refused with the text "This account cannot sign in. Contact your chapter." (`common.errors.accountExpelled`, asserted in English, and the Bulgarian text after switching language).
2. `advisor.demo` searches `Plamen`, opens the drawer and sees no private-data leak (no `@` in the page).
3. `officer.demo` sees only `ch-1` rows; `/members?member=u-p06` shows not-found; `?member=u-s11` shows the "Waiting for national verification" notice and no action.
4. `admin.demo` filters by chapter and sees `u-p06`; follows `/members?member=u-s11`, sees the verification link.
5. `national.officer.demo` at `/members` gets the permission-denied page.
6. No console errors or warnings; no horizontal scroll at 390 and 320 px; the focused reason field in the status dialog is not hidden behind the bottom bar.

---

### M2a.1 `profile`: own profile, privacy, password, consents (stage 2)

**Route:** `/profile` (any signed-in account). Section anchors for deep links: `#personal`, `#privacy`, `#password`, `#consents`, `#onboarding`, and `#security` (an alias wrapper around the password and account-info cards; the seeded "new sign-in" notifications link to `paths.profile('security')`).

**Files owned:**
- `apps/member/src/features/profile/pages/ProfilePage.tsx` (replace the placeholder, keep the default export) and `ProfilePage.test.tsx`
- `apps/member/src/features/profile/components/ProfileSummaryCard.tsx`, `PersonalDetailsForm.tsx`, `PhoneVerification.tsx`, `PrivacyForm.tsx`, `ChangePasswordForm.tsx`, `ConsentsCard.tsx`, `AccountInfoCard.tsx` (+ tests)
- `apps/member/src/features/profile/lib/avatar.ts` (+ test)
- `apps/member/src/i18n/fragments/profile.en.json` and `profile.bg.json`
- `apps/member/e2e/profile.spec.ts`
- Contract (additive, bug 6): `apps/member/src/data/repositories/memberRepository.ts` (interface: two new methods), `data/mock/repositories/memberRepository.ts` (`updateOwnProfile` and the new methods only), new `memberRepository.phone.test.ts`, `data/store/schema.ts` (add optional `pendingPhone` and `phoneVerifiedAt` to `MemberRecord`; additive optional fields, so **no `SCHEMA_VERSION` bump**; a record without `phoneVerifiedAt` counts as verified at `joinedAt`, so no seed edit), `domain/types/members.ts` (remove `phone` from `OwnProfileUpdate`; add `phoneVerifiedAt` to `MemberPrivateFields`; add the request/confirm input types) and `domain/schemas/members.ts` (remove `phone` from `ownProfileUpdateSchema`; unknown keys are stripped; add the two new schemas), `data/hooks/members.ts` (two hooks)
- **One hunk in an existing test:** the `it('members can change only bio, avatar, phone and privacy')` block in `data/mock/repositories/memberRepository.test.ts` (it sends `phone` and expects it in `private.phone`). M2a.1 edits only that block (the phone is now ignored and unchanged); the rest of the file belongs to M2a.5.

**Hooks used:** `useCurrentMember()`, `useUpdateOwnProfile()`, `useChangePassword()` (`data/hooks/auth.ts`), `useMyOnboarding()` (read-only summary), `useChapterName()` (from `@/components/common`); new `useRequestPhoneChange()` and `useConfirmPhoneChange()`. **Permissions:** `member.profile.update` (scope self) through `canEditMemberProfile`; when it is false the page is read-only with no Save. `member.profile.read` (self) is why the owner sees their own restricted fields. No role gating; officers, advisors and admins get the same self-edit and no extra powers.

**Behaviour:**
- **Summary card:** avatar (initials fallback), name, chapter, imported position (labelled "demo data"), DeM ID (not for parents), member since.
- **Personal details:** edit bio (`LIMITS.bio`), avatar (client validation of type and size; the image is resized to 256 px and re-encoded through a canvas, which also strips EXIF; remove sets `null`; a note says avatars are visible to chapter members). **The avatar upload is disabled, with an explanation, when the member has no `photo` consent record** (`u-s08`, `u-t03`; decision 12). Save is disabled until the form is dirty; server `ValidationError` maps to fields; success toast.
- **Phone (bug 6 fix):** the number can be changed but **not cleared** (the brief makes it mandatory). A change does not replace the stored number. `requestPhoneChange(phone)` stores a pending number and a one-time code and returns the code for on-screen display only in demo mode (as the signup flow does with `simulatedPhoneCode`). `confirmPhoneChange(code)` replaces the number, sets `phoneVerifiedAt`, and audits it (field names only, never the number). While a change is pending the UI shows the old number as verified and the new one as "waiting for confirmation", with a limited number of attempts and expiry. The code input allows paste and uses `autocomplete="one-time-code"`. `updateOwnProfile` no longer accepts `phone`.
- **Privacy:** the `showInDirectory` switch (hidden for parents, who are never in the directory). The `allowMessages` switch is **hidden for everyone** until messaging returns in Phase 3 (bug 9); its stored value is unchanged.
- **Change password:** current, new, confirm; live `PasswordRules` (reuse `features/auth/components/PasswordRules.tsx`); `autocomplete` `current-password` and `new-password`; paste allowed; field errors from `useChangePassword`; on success the fields are cleared, a toast shows, and the user can sign in with the new password. No value is ever logged.
- **Consents:** read-only list of the kinds present (privacy, terms, photo), each with version and accepted date. `u-s08` and `u-t03` have no `photo` record and the list shows only what exists. A note explains how to withdraw (contact the chapter secretary); there is no withdraw flow.
- **Account info:** username (owner only), member since, last sign-in (no login history exists, so only `lastLoginAt`).
- **Links:** "Notification preferences" to `/notifications?tab=preferences`; "My onboarding answers" (summary of current answers) to `/onboarding`, shown only when `useMyOnboarding` says it applies. A parent also sees the linked children's **names only**.

**Per persona:**
- `member.demo` (17): sees name, initials, chapter, position (demo data), email, phone, birth date, consents (with versions). Edits bio and phone: requests `+359 000 000 999`, sees the demo code, confirms, and the number is verified. Toggles `showInDirectory`. Changes the password (`Demo!Member2026` to `New!Password2026`), signs out and back in with the new one.
- `parent.demo`: same page; no DeM ID, no `showInDirectory`, linked child by name only (no child contact data); onboarding link only if the parent questions apply.
- `officer.demo`, `advisor.demo`, `treasurer.demo`: same self-edit; role shown read-only.
- `national.officer.demo`, `admin.demo`: same page; the password change shows up in the admin audit log.
- Seed persons with privacy overrides (`allowMessages: false`, `showInDirectory: false`, from `seed/people.ts`) load their stored values. A member without photo consent has the avatar upload disabled.

**Acceptance criteria:**
1. `/profile` renders for all seven personas with a form skeleton, an error state with retry, and no console errors.
2. Own restricted fields appear only here, only to the owner. They never appear in audit metadata, toasts, the document title or query keys.
3. Bio, avatar, privacy and password flows work as above, with server errors mapped to fields and focus moved to the first invalid field.
4. **Bug 6:** a phone change never takes effect until the code is confirmed; the old verified number stays until then; `updateOwnProfile` ignores `phone` (it is no longer in the type or schema); both steps are audited without the number.
5. `#personal`, `#privacy`, `#password`, `#consents` and `#security` scroll to their section. **Every seeded notification link that targets `/profile` scrolls to an existing element** (a test enumerates the seeded links).
6. Chapter, position, role and member type are not editable, whatever the client sends.
7. Bilingual with parity, axe clean in light and dark, single-column mobile layout. No edits to `routes.ts`, `routeAccess.ts`, `lib/routes.ts`, `UserMenu.tsx`, `MorePage.tsx`, `en.json` or `bg.json`.

**Unit tests:**
- `ProfilePage.test.tsx`: renders the member's data; the parent has no DeM ID and no child contact data; saving the bio writes a `member.profile_updated` audit entry with field names only; an invalid phone shows the localized error; Save is disabled when clean; the parent has no `showInDirectory`; no `allowMessages` switch for anyone; change-password happy path (rules checklist, success, can log in again), wrong current password and weak password errors; consents show only existing kinds; avatar upload disabled for a member without photo consent; Bulgarian render; axe in both languages.
- `avatar.test.ts`: rejects a wrong type and an oversized file, outputs a small data URL within `imageUrlSchema`.
- `memberRepository.phone.test.ts`: request does not change the stored number; wrong code fails and counts attempts; correct code sets `phoneVerifiedAt` and the new number; expiry; both audited without the number; `updateOwnProfile({phone})` does not change it.

**E2E `apps/member/e2e/profile.spec.ts`:**
1. `member.demo` opens Profile from the user menu, edits the bio, requests a phone change, confirms with the on-screen code, sees "verified".
2. Changes the password, signs out, and signs in with the new password (the old one fails).
3. Toggles directory visibility. Then `/chapter` as another persona confirms the effect (optional if M2a.4 ordering allows).
4. `parent.demo`: no DeM ID, no directory switch, child name only.
5. `/profile#security` scrolls to the security section.
6. No console errors or warnings; no horizontal scroll at 390 and 320 px.

---

### M2a.4 `chapter`: My Chapter, directory and chapter switcher (stage 2)

**Route:** `/chapter` (guard `chapter.read`). Optional `?c=<chapterId>` for the national chapter switcher (same route; no new route entry). Parents hold no `chapter.read`, so the guard denies them and they get no nav entry.

**Files owned:**
- `apps/member/src/features/chapter/pages/MyChapterPage.tsx` (replace the placeholder, keep the default export) and `MyChapterPage.test.tsx`
- `apps/member/src/features/chapter/components/ChapterDetails.tsx`, `ChapterLeaders.tsx`, `ChapterDirectory.tsx`, `ChapterSwitcher.tsx`, `ChapterSummaryPanel.tsx` (+ tests)
- `apps/member/src/i18n/fragments/chapter.en.json` and `chapter.bg.json`
- `apps/member/e2e/chapter.spec.ts`
- Mock fixes: `data/mock/repositories/memberRepository.ts` (`directory()` only) and a new `memberRepository.directory.test.ts`; `data/mock/services/views.ts` (add one `listedCandidates(chapterId)` helper; M2a.5 has finished with this file by stage 2); `data/mock/repositories/chapterRepository.ts` (`chapterDetail` leaders block and `summaries()`) and a new `chapterRepository.summaries.test.ts`; `domain/types/chapters.ts` and `domain/rules/chapters.ts` (+ test) for the reduced summary shape. **No `boundPolicy.ts` edit:** `canViewRoster` and `canUpdateChapter` already exist there.

**Hooks used:** `useChapter(id)`, `useChapterSummaries()`, `useDirectory(id)`, `useChapters()`, `useChapterName()` (from `@/components/common`), `useCurrentMember()` (home chapter). **Permissions:** `chapter.read` (route and `canViewDirectory`). Links use the route's own rule: "Open roster" only when `canAccessRoute(subject, 'members')`, and "Edit chapter" (to `/admin/chapters`, M2c) only when `canAccessRoute(subject, 'adminChapters')` (which needs `system.manage` and `chapter.update`), **not** `canUpdateChapter` alone: the Chapter Chairman holds `chapter.update` (via `ROSTER`) but not `system.manage`, so `canUpdateChapter` alone would show a link that lands on the permission-denied page; the Secretary holds neither. The switcher is data-driven (`summaries.length > 1`), never role-name driven.

**Behaviour:**
- **Details:** name, city, description, founded date, meeting schedule, venue, address and notes (`KeyValueList`), the fictional-demo notice (`chapter.isFictional`), and leaders.
- **Directory:** a `DirectoryEntry` whitelist projection only (display name, position, avatar-or-initials, leader flag), leaders first and then by name, client-side search by name and position in both languages, distinct empty and filtered-empty states, card list on mobile. **No Message or contact action** (bug 9) and the entry no longer carries `canContact` at all (removed by M2a.5), and no email, phone, username, birth date or age. Avatars only for members with photo consent (the repository returns `null` otherwise).
- **One candidate set:** `directory()` and `chapterDetail().leaders` share one `listedCandidates(chapterId)` helper in `services/views.ts`. It builds the candidates from home-chapter members plus members with a `chapter` or `multi_chapter` assignment for that chapter, de-duplicated, and applies `isListedInDirectory`.
- **Counts and summaries panel:** the headline figure is `activeMemberCount`; the label says "members", and the directory count is labelled "listed". The panel shows `activeMemberCount`, `leaderCount` and upcoming events to every reader of the chapter. The operational fields (total `memberCount`, `pendingApprovalCount`, `lastActivityAt`, posts in 30 days) are returned by `chapters.summaries()` **only** to subjects who hold `chapter.directory.read` in that chapter (chapter staff, council, national roles); for ordinary members `memberCount` equals `activeMemberCount`, `pendingApprovalCount` and `lastActivityAt` are `null` (types become nullable), and the same reduction applies to `ChapterDetail.memberCount`. The difference "members minus active members" therefore cannot be computed by a plain member (a small chapter would otherwise reveal one suspended or pending person). No breakdown by age or minors, no per-member activity. Links to `/events` and `/news` rather than new lists.
- **Switcher:** only when `summaries.length > 1` (national roles); `FilterSelect`, selection in `?c=`, defaulting to the home chapter. An unreadable `?c=` (for example `?c=ch-4` as a member) falls back to the home chapter without revealing anything. The selection resets and the query cache re-keys when the demo role switcher changes persona.

**Per persona:**
- `member.demo`: Sveta Sofia, founded 2021-06-05, meets 2nd and 4th Saturday 11:00-13:00 (fictional venue). Leaders Daniel Iliev (Master Councilor, `u-s01`) and Stefan Angelov (Senior Councilor, `u-s02`) and others. The directory excludes Radoslav Petkov (`u-s09`, `showInDirectory: false`), suspended Simeon Atanasov (`u-s10`) and pending Lyubomir Nedelchev (`u-s11`). Plamen Todorov (`u-s05`, `allowMessages: false`) appears like any other entry with no contact action, and nothing in the entries reveals his messaging setting. Reduced summary panel (active members, leaders, upcoming events; no pending approvals, no last activity). No switcher.
- `parent.demo`: permission denied, not in the nav; `directory()` throws `ForbiddenError`.
- `officer.demo`, `advisor.demo`: as the member plus the full operational panel and an "Open roster" link (the `/members` route is allowed for them). No "Edit chapter" link (the `/admin/chapters` route is not allowed for them).
- `treasurer.demo`: as the member plus the full operational panel (holds `chapter.directory.read`), no "Open roster" and no "Edit chapter" link.
- `national.officer.demo` (home `ch-2` Plovdiv): defaults to `ch-2`, switcher over `ch-1`..`ch-5`, picking Burgas (`ch-4`) loads its details, leaders, directory and summary; no "Open roster" (route denied for `nat_coord`).
- `admin.demo` (home `ch-3` Varna): same, plus "Open roster" and the "Edit chapter" link.

**Acceptance criteria:**
1. `/chapter` shows the home chapter by default for each persona that may read it, in both languages, with skeletons and an error state with retry.
2. The directory contains only active, opted-in members. Leaders and directory are consistent (one `listedCandidates` helper), so a leader appears in both, exactly once.
3. **No `@`, phone pattern, username, birth date, age or `canContact` appears in the rendered DOM or in the entries**, and no Message button exists for any persona.
4. Parents are blocked at the route and at the repository. Members cannot load another chapter (`?c=` falls back).
5. Plain members never receive `pendingApprovalCount` or `lastActivityAt`, and cannot derive suspended or pending counts; staff and national roles do.
6. "Edit chapter" and "Open roster" appear only when the corresponding route is allowed for the subject.
7. National roles get the switcher with five chapters; the selection survives reload and persona change resets it.
8. Bilingual with parity; axe clean; no horizontal scroll at 320 and 390 px. No edits to `routes.ts`, `routeAccess.ts`, nav, `en.json` or `bg.json`.

**Unit tests:**
- `MyChapterPage.test.tsx`: the member sees details, meeting info and leaders in English and Bulgarian; the directory excludes `u-s09`, `u-s10`, `u-s11` and includes `u-s05` without any contact action; leaders sort first; the rendered text has no `@` and no phone pattern, and entries match `DIRECTORY_ENTRY_FIELDS` (which has no `canContact`); a parent gets the permission-denied page and `useDirectory('ch-1')` rejects with `ForbiddenError`; the coordinator sees five switcher options defaulting to `ch-2` and picking `ch-4` loads it; the member has no switcher and `?c=ch-2` does not leak `ch-2` data; search by Bulgarian and English names; the member sees no pending approvals or last activity, the advisor does; advisor has no "Edit chapter" link, admin has it; axe for the member and the coordinator.
- `memberRepository.directory.test.ts`: `directory(ch-1)` equals the leaders plus the other listed members, de-duplicated; a chapter-assigned leader whose home chapter differs appears exactly once; opted-out leaders stay hidden; `u-s08` and `u-t03` have no avatar.
- `chapterRepository.summaries.test.ts`: `member.demo` summary has `pendingApprovalCount === null`, `lastActivityAt === null` and `memberCount === activeMemberCount`; `officer.demo` and `national.officer.demo` get the full values; `ChapterDetail.memberCount` follows the same rule.

**E2E `apps/member/e2e/chapter.spec.ts`:**
1. `member.demo` opens `/chapter` from the mobile bottom bar, sees Sveta Sofia and the directory, searches `Iliev`, sees no email text.
2. `parent.demo`: no My Chapter nav item; `/chapter` shows the access-denied state.
3. `national.officer.demo`: switcher visible, choose Burgas, details and summary change, the URL carries `?c=ch-4`, a reload keeps it.
4. Bulgarian toggle shows the Bulgarian chapter name and meeting schedule.
5. No console errors or warnings; no horizontal scroll at 390 and 320 px.

---

## Shared files and how conflicts are avoided

Each item owns its own feature folder, its own i18n fragment pair and its own e2e file, so most files never collide. Every shared file has **exactly one owner per stage**; where a later stage touches the same file, the stage order makes it sequential:

| Shared file | Who may touch it | Rule |
|---|---|---|
| `src/data/errors.ts`, `src/i18n/en.json`, `bg.json` (`common.errors.accountExpelled`, `common.errors.messagingDisabled`, `auditActions.resource.downloaded` label, `common.unsavedChanges.*`), `src/domain/types/audit.ts`, `src/i18n/fragments/messages.{en,bg}.json` (status notification bodies without reason), `src/i18n/fragments/content.{en,bg}.json` (the four `unsaved` keys are removed) | **M2a.0 only** (orchestrator, before stage 1) | The only edits to the central language files and to the error and audit types in the milestone. No work item touches them. |
| `src/components/common/UnsavedChangesGuard.tsx` (+ a new small test, `components/common/index.ts`) and the import in `PostEditor.tsx` | **M2a.0 only** | Moved from `features/content/components/`; M2a.2 and M2a.3 import it from `@/components/common`. |
| `src/data/mock/repositories/memberRepository.ts` | M2a.5 (stage 1), then M2a.1 and M2a.4 (stage 2) | M2a.5 owns `list`, `get`, `setStatus`, `sendMessage`, `listMyMessages` and `services/views.ts` projections. M2a.1 adds `requestPhoneChange`, `confirmPhoneChange` and changes `updateOwnProfile`. M2a.4 changes `directory()` only. M2a.1 and M2a.4 edit different functions. |
| `src/data/mock/repositories/memberRepository.test.ts` | M2a.5 (stage 1); M2a.1 edits **only** the single `it('members can change only bio, avatar, phone and privacy')` block | All other new tests go in new files (`memberRepository.phone.test.ts`, `memberRepository.directory.test.ts`). |
| `src/data/repositories/memberRepository.ts` (interface) | M2a.5 (doc comments only), then M2a.1 (two new methods) | Sequential. |
| `src/data/mock/services/views.ts` | M2a.5 (stage 1), then M2a.4 (one `listedCandidates` helper) | Sequential. |
| `src/domain/types/members.ts`, `domain/schemas/members.ts` | M2a.5 (stage 1: username, status schema, reason cap, remove `canContact`), M2a.1 (stage 2: remove `phone` from `OwnProfileUpdate`/`ownProfileUpdateSchema`, add phone fields) | Stage order makes it sequential. Stage-2 builders start from the integrated stage-1 branch. M2a.4 does not touch them. |
| `src/domain/rules/directory.ts` (+ test) | M2a.5 only | Whitelist without `canContact`. |
| `src/data/store/schema.ts` | M2a.1 only | Optional fields on `MemberRecord`; no `SCHEMA_VERSION` bump. |
| `src/domain/types/chapters.ts`, `domain/rules/chapters.ts`, `data/mock/repositories/chapterRepository.ts` | M2a.4 only | Reduced summary shape and `listedCandidates` use. |
| `src/auth/policy.ts`, `boundPolicy.ts`, `policy.test.ts` | M2a.5 only (`canChangeMemberStatus`) | Additive only. The pinned matrix tests must stay green. M2a.4 does not edit them. |
| `src/data/hooks/members.ts` | M2a.1 | One additive pair of hooks. |
| `src/data/hooks/notifications.ts`, `resources.ts` | nobody | Already complete. |
| `data/mock/repositories/notificationRepository.ts`, `resourceRepository.ts`, `authRepository.ts`, `auditRepository.ts` | one owner each (M2a.2, M2a.3, M2a.5, M2a.5) | No overlap. |
| `src/app/routes.ts`, `auth/routeAccess.ts`, `lib/routes.ts`, nav and layout files, `NotificationBell.tsx`, `MorePage.tsx`, `UserMenu.tsx`, `FeaturePlaceholder.tsx` | nobody | No change needed; builders must not edit them. If a builder thinks a change is needed, it reports it and does not make it. |
| `apps/member/e2e/m2a-links.spec.ts` (cross-screen link check: one seeded link of each kind per persona) | the orchestrator, after stage 2 | Not owned by any work item. |
| `README.md` screen-status table, `docs/PROGRESS.md`, `docs/DECISIONS.md` | the orchestrator only | Workflow agents never edit them. |
| `package.json`, `package-lock.json` | nobody | No new dependency. If one is truly needed, the builder stops and reports. |

Further rules:
- **Stage order** (see above) is the main protection. Stage-2 builders start from the milestone branch after stage 1 is integrated.
- **Test file names** are new per item. Existing test files are extended only by their single owner (exception: the one named hunk above).
- **Seed:** nobody edits `data/mock/seed/*` except by deliberate, tested change. Tests that need other states (an expelled account, a pending phone change) create them through the repositories. If a seed count test must change, the item says so in its summary.
- **E2E ports:** each worktree passes its own `E2E_PORT` (the workflow does this); each spec is independent and does not rely on another spec's database.
- **Integration:** the orchestrator merges the stage branches in id order and resolves any residual conflict by keeping both additive hunks.

## Mock fixes this milestone must make (logic bugs 1-9: fix, do not port)

**In scope for M2a** (fixed in the mock, with tests, and re-stated in the M3 spec as contract the SQL must match):

| Bug | Fix | Item |
|---|---|---|
| **2** Rosters leak emails (`username` = email) | Remove `username` from `MemberSummary`. In `MemberDetail.account`, return `username` only when `private` is non-null (type `string \| null`). Remove it from the `matchesSearch` haystack in `memberRepository.list`. Adjust every consumer found by the `grep`. Seed `usernameOf()` can stay (it is only the login name of fictional people), but nothing outside the owner's own profile may display it. | M2a.5 |
| **3** Expelled accounts can sign in | `authRepository.login` rejects `expelled` as it does `suspended` and `pending`: `ForbiddenError('account_expelled')` (added to `data/errors.ts` by M2a.0), shown with `common.errors.accountExpelled` ("This account cannot sign in. Contact your chapter."). No session, no `auth.login` audit entry. A session that is already open stops working once the status is not `active` (already true through `currentSubject`/`getSession`; pinned by a test). | M2a.5 |
| **6** Changed phone not re-verified | `requestPhoneChange` / `confirmPhoneChange` with a pending number and a one-time code; `updateOwnProfile` can no longer change the phone. `MemberPrivateFields` gains `phoneVerifiedAt`. Audited without the number. | M2a.1 |
| **9** 1:1 adult-minor messages with no audit | (a) Message-type notifications (`n.link?.entityType === 'message'`) are excluded from `notificationRepository.list` (filter **before** the `limit` slice) and `unreadCount`; `markAllRead` leaves hidden rows unchanged. (b) `memberRepository.sendMessage` throws `ForbiddenError('messaging_disabled')` for everyone and `listMyMessages` returns `[]`, so the contract cannot be used even by a hand-written call. (c) No screen has a messaging entry point; the `allowMessages` toggle is hidden and `canContact` is removed from `DirectoryEntry`. The seeded `messageReceived` rows and the stored `allowMessages` values stay in the seed (data is not deleted). The M3 spec gets a note: no messages table or RPC until Phase 3, which needs audit and adult-minor rules. The seeded announcement that still says members "can contact you through in-app messages" is left unchanged (seed rule) and is listed in the PR as a known stale string. | (a) M2a.2, (b) and (c) M2a.5, switch M2a.1 |

**Other mock fixes that belong to the screens of M2a** (not on the numbered list):
- **Dead links.** `/notifications` (bell "View all", bottom nav, More page), `/profile` and `/profile#security` (user menu, More page, new sign-in notifications), `/resources?q=<title>` (new-resource notifications), `/members?member=<id>` (seeded notifications for `u-s11`, `u-s10`, `u-s07`) and `/chapter` (the former message link) all land on real screens. The orchestrator's `m2a-links.spec.ts` opens one link of each kind.
- **Members roster is staff-only in the repository (decision 10).** `memberRepository.list` and `get` require `member.access.manage` in the row's chapter scope (`get` also allows the member's own record). The alternatives `chapter.directory.read` (held by treasurer, Master Councilor, councillors, `nat_coord`) and `role.read`, and the `canViewRoster` filter, are dropped from these two methods. `canViewRoster` stays only as the UI/link predicate for M2a.4. The M3 spec restates it: RLS on members must mirror it.
- **Directory and roster projections (decision 12).** `canContact` is removed from `DirectoryEntry` and `DIRECTORY_ENTRY_FIELDS`. `directoryEntryFor` and `toMemberSummary` return `avatarUrl: null` unless the member has a `photo` consent record (`u-s08`, `u-t03` have none).
- **Resources:** `simulateDownload` becomes atomic (the increment reads the row and updates it inside one `db.transaction`, through an updater function, the same shape as bug 4) and writes a `resource.downloaded` audit entry for rituals, and the ticket carries `watermarkedFor` (the reader's display name). `update()` rejects archived resources (`invalid_transition`). Category `rituals` can only be created or set by national-scope uploaders (decision 5, a new rule that is not in the permission matrix).
- **Notifications:** `updatePreferences` refuses `account.inApp = false`.
- **Members status:** `setStatus` uses a shared transition rule (`active` to `suspended`/`expelled`, `suspended` to `active`/`expelled`, `expelled` to `active` only for national scope, `pending` to `active` only when the subject holds `account.verify` (`canVerifyAccount`), nothing to `pending`, and `pending` to `suspended` or `expelled` is invalid) and the shared `canChangeMemberStatus`, which delegates to `canVerifyAccount` for pending rows; the status schema is restricted to `active | suspended | expelled`; the reason is 5 to 300 characters; suspend and expel also end special assignments. The reason goes into the audit summary only; the member's notification text is generic (decision 11). `auditRepository.managesEntity` gets a `member` case: `canManageMember(subject, record)` (otherwise `forEntity` would show nothing to chapter staff).
- **Chapter:** `directory()` and `chapterDetail().leaders` share one `listedCandidates` helper (home-chapter members plus chapter or multi-chapter leaders, de-duplicated). `chapters.summaries()` and `ChapterDetail.memberCount` are reduced for subjects without `chapter.directory.read` in that chapter (decision 13).

**Not in M2a (owner milestone in brackets; the screen never exposes them):**
- **1** Pre-approved invitations trusting the invitee-typed DeM IDs (invitations; takes the IDs from the invitation row; M3 schema and RPC, M2b/M3 for the mock). M2a.5 only shows links by name and does not edit them.
- **4** RSVP capacity is read-then-write (events; M3 atomic RPC, M2b for the mock). The resource download counter fix above is the only "same shape" fix here.
- **5** `boundPolicy.checkAssignRole` passes `currentRole`, not `currentRoles[]` (M2c roles screen and M3). M2a.5's new `canChangeMemberStatus` is written against the roles array so it does not copy the mistake.
- **7** Onboarding insights have no minimum group size (M3; the M2a.4 summaries panel deliberately shows no per-age or minors breakdown, and plain members get only the reduced counts).
- **8** Public `invitations.preview(token)` exposes email, names and DeM IDs (M3/M4 with the public site).

## Decisions this milestone records (DECISIONS.md, "open to correction by the product owner")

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

## Questions for the product owner (defaults applied above are the safer ones)

- Should the member be told the reason for a suspension or expulsion (decision 11)? Default: no, the reason is audit-only.
- Is it right that members without a photo consent record show no photo anywhere in staff or member lists (decision 12)?
- Should treasurer, councillors and the national coordinator ever read the roster (decision 10)? Default: no, staff roster access is `member.access.manage` only.
- Rituals as national-only uploads is a new rule (decision 5): confirm or give the intended rule so the matrix can be updated.
- The seeded privacy announcement still says that other members can contact you through in-app messages. Update the text now or leave it until messaging returns (default: leave, listed in the PR)?
- Should total member counts and last activity of a chapter be visible to ordinary members at all (decision 13)? Default: no.

## Out of scope

- **Messaging UI** (inbox, compose, "Message" buttons): hidden until Phase 3 (bug 9).
- **Admin console (M2c):** roles and special assignments, audit log viewer, chapters admin (`/admin/chapters`), translations, DI-export CSV import.
- **Event editor, attendance sheet, seven obligatory days, officer workspace, helpdesk, global search (M2b).**
- **Supabase (M3 schema/RLS/RPCs, M4 repositories/edge functions):** real SMS and email, real file upload and storage, signed URLs, ritual watermarking (M4).
- **Public site (M5)** and anything that exposes member data to the public.
- Consent withdrawal, mark-as-unread, a per-reader download log, notification pagination in the repository, server-side directory search and pagination.
- Any new route, nav entry, role or permission, and any change to `docs/ROLES-AND-PERMISSIONS.md`.
- Changes to the seed, except by a deliberate, tested change that the builder reports.

## Done after the workflow (orchestrator checklist)

- [ ] Run `build-milestone` with the two stages above (after the M2a.0 shared edits are committed). Every agent on `sonnet`. Record the workflow run id, agent count and results in PROGRESS.md (on `docs/progress-tracker` only).
- [ ] Merge the stage branches into `milestone/M2a-member-screens`; write `e2e/m2a-links.spec.ts` (one seeded link of each kind per persona, including `/profile#security`); run the full check line (typecheck, lint, format:check, test, `CI= npm run test:e2e`) and `npm run check:bundle -w @demolay-bg/member`.
- [ ] Review lenses (at least): privacy (no email, phone, birth date, age or avatar leaks; no `@` in rosters; no `canContact`; no avatar without photo consent; reason not in notifications), permissions (UI predicates equal repository checks, no role-name branching, links use route rules), i18n (parity and real Bulgarian), accessibility (axe, focus, 44 px targets, the WCAG 2.2 checks in Conventions), mock contract (does the Supabase implementation have a clear spec for each repository change?). Adversarial verification of each finding; fix loop until green.
- [ ] Verify by hand at 320, 360, 390 and 1280 px in light and dark: each persona on each screen, a Bulgarian pass, a keyboard-only pass of the dialogs and the drawer.
- [ ] Confirm the nine bugs table above (fixed or deferred) against the code, and tick items 2, 3, 6 and 9 in PROGRESS.md "Logic bugs" (as fixed in the mock; real fix still in M3). Hand the changed mock contract (repository interface additions, removed `username` and `canContact`, staff-only `list`/`get`, disabled messaging, reduced summaries, `phoneVerifiedAt`, `resource.downloaded`, photo-consent avatars) to the M3 owner.
- [ ] Update README: screen-status row ("Documents and rituals" and the others) to Done; no other README change.
- [ ] Append the DECISIONS.md entries (list above) and hand the owner questions to the product owner.
- [ ] Open the **M2a PR** (one PR; branch `milestone/M2a-member-screens`): name the milestone, list the checks and their results, point at the DECISIONS.md entries and the known stale announcement string. Update PROGRESS.md with the PR number. Never push to `main`; the product owner merges.
- [ ] After merge: delete the integration worktree, fast-forward the next milestone branches if they stack on it.
