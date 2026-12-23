# M2f: Dues (who owes what), payments by bank transfer and Stripe, treasurer oversight pages, old debts

**Branch:** `milestone/M2f-dues`, branched from `main` **after M2d (people registry, parent links, automatic senior) and M2i (launch content) have merged; it does not wait for M2e (officers with terms), which is built after it**. Worktree: `.claude/worktrees/milestone-M2f`. M2f touches `apps/member`, `supabase/` (one database item in **band 95** on **DB slot 8**, new edge functions, one hunk in M4b's `scheduled` function), `scripts/` (the band registration and one module inside M2d's import script) and `docs/`. Build order for these milestones: **M2d (band 93), M2i (98), M2f (95), M2e (94), M2g (96)**, one after another; every database item uses slot 8.

**Goal:** from January 2027 every **active** member owes dues, monthly, quarterly or yearly. The app tracks who owes what: charges per period, payments, balance and arrears. Payers (the member, or the parent of a minor) see their balance and how to pay. They pay by **bank transfer** (the Treasurer records it) or by **Stripe** (built behind a provider interface, disabled until the Foundation's account exists). The National Treasurer, admins and sysadmins get an oversight page; chapter Treasurers and Chairmen get the same for their chapter. The old debts from the 2022–2026 ledger are imported as opening balances and kept **apart** from the new tracking. Every payment gets a **numbered receipt**. Everything is audited. Money is integer cents in EUR.

**Build order, bands and shared names (binding for M2d to M2i, identical in each spec).** Order: **M2d (band 93), M2i (98, built right after M2d), M2f (95, dues, built before M2e so that dues are tracked from January 2027), M2e (94), M2g (96), M2h (97)**, each after the previous has merged; every database item of the six uses **DB slot 8** and they run one after another (`scripts/db-slot.sh down-all` between them). Distinct per milestone: migration sequence `20260101<band>NNNN`; pgTAP prefixes `93_people_*`, `98_events_*`, `98_legal_*`, `98_feed_*`, `94_governance_*`, `95_dues_*`, `96_usage_*`, `96_library_*`, `96_parents_*`, `96_tours_*`, **`97_chat_*`, `97_comments_*`, `97_help_*`, `97_apply_*`, `97_calendar_*`**; `portBase` 5410 (M2d), **5910 (M2i)**, **5510 (M2e)**, 5610 (M2f), 5710 (M2g), **5810 (M2h)**; i18n namespaces (M2d `adminPeople`, `adminWaves`, `claim`, `welcome`, `minors`, `peopleDb`; M2i `legal`, `legalDb`, `eventsOpen`, `eventsOpenDb`; M2e `offices`, `minutes`, `minutesAttendance`, `chapterSetup`, `governanceDb`; M2f `dues`, `duesPage`, `treasury`, `receipts`; M2g `adminUsage`, `library`, `parents`, `abroad`, `imageScrub`, `usageDb`, `libraryDb`, `parentsDb`, `tours`, `toursDb`, **M2h `chat`, `chatDb`, `chatReports`, `comments`, `commentsDb`, `faq`, `faqDb`, `apply`, `applyDb`, `calendarDb`**); `SCHEMA_VERSION` 9 now, 11 after M2d, 12 after M2i, 13 after M2f, **15 after M2e**, 17 after M2g, **19 after M2h**; the only SQL seed is M2f's `99_dues` (reference rows inserted by a migration, such as M2g's `app.usage_features`, M2h's FAQ and M2i's launch `consent_documents` rows, are not seeds); every M2x.0 adds its own band to `KNOWN_BANDS` on the merged line. **"Admin"** means the Executive Officer (EO; code `exec_director`, retitled by M2d.0 (n)), the National Representative and the National Secretary (the national roles with administration rights, M2c decision 27 and M2d), besides the system administrators. **M2i (band 98) is built right after M2d and applies last on a fresh reset (band-order trap):** no milestone from M2e to M2h replaces `update_event`, `cancel_event` or `internal.event_json` (M2i.1 owns them), and M2e to M2h objects name M2i's `events` columns (`needs_details`, `revision`, `open_added`) only inside plpgsql bodies. M2i is specified in `docs/milestones/M2i.md`. **Production is applied in build order (M2f's band 95 before M2e's band 94) with `supabase db push --include-all` after a rehearsal on a restored production dump; a fresh reset applies in band order (94 before 95).** So M2f needs nothing from M2e, and M2e's migrations name M2f's tables and functions only inside plpgsql bodies.

| Id | Where | What |
|---|---|---|
| M2f.0 | (orchestrator) | Re-verify M2d, M2i, the role fallback (V-b) and M4b; band, seed and test names; grants edit; central keys; routes and nav; pinned counts |
| M2f.1 | `supabase/` (database, band 95, slot 8) | Tables, RLS, ledger rules, RPCs, charge generator, reminders, provider-event and legacy-import service functions |
| M2f.2 | `apps/member/src` (domain, mock, hooks) | Types, schemas, rules (periods, proration, reference, IBAN), foundation config, the `DuesRepository` interface, its mock, hooks, shared i18n |
| M2f.3 | `/dues`, `/dues/old` | Payer page: balance, charges, history, plan, how to pay, card button; old debts view |
| M2f.4 | `/treasury` | Oversight: overview, members, payments (record, void), adjustments, old debts, rates and settings, CSV export |
| M2f.5 | `supabase/functions` | Payment provider interface, Stripe adapter, `payment-checkout`, `payment-webhook`, `dues-daily` job hunk, health field |
| M2f.6 | `scripts/people-import/legacy-dues.ts` | The old-debts derivation and loader that M2d.3's import script calls at two named call sites; fictional fixture test |
| M2f.7 | `apps/member/src/data/supabase`, `e2e-db` | Supabase `DuesRepository`, parity with the mock, full-stack flows |
| M2f.8 | `/dues/receipt/:paymentId` | Numbered payment receipt (printable page, Bulgarian and English) for every payment, from the Foundation |

## Phase placement (says what moves)

The roadmap put dues and the ledger in **Phase 2** (M7–M10, "Money and events"). The owner now wants dues from January 2027, before launch is complete. **Dues tracking, the payer page, bank-transfer recording, the Stripe wiring, treasurer oversight and old debts move into Phase 1.** They are built here, after M4b.

Stays in **Phase 2**:
- event and dinner payments attached to RSVP;
- recurring donations and donation transparency;
- mass email;
- bank-statement import and automatic matching;
- going live with Stripe beyond configuration (the account, keys, webhook endpoint and a test payment are an owner step);
- fiscal receipts and tax invoices (the Executive Officer (EO) owes the accountant's answer, ROADMAP line 135); the **numbered payment receipt** of M2f.8 is Phase 1 and is a primary accounting document under the Accountancy Act, not a VAT invoice

## Answers of 2026-12-22, built into this spec

**Who "the owner" is here.** The answers of 2026-12-22 were given by `gio-atp`, co-owner of the GitHub organisation `DeMolayBG`, and accepted by the **product owner, `kOkO34344`**, with the merge of #55. Where this spec credits an answer, a decision or a file to "the owner", it means `gio-atp`. Merges, corrections and open questions go to the product owner.

- Dues start **January 2027**. Cadence **monthly, quarterly or yearly**, chosen by the payer. **8 EUR a month, 24 a quarter, 96 a year**, no discount, **confirmed by the owner on 2026-12-22**; the amounts are configuration.
- **Only active members owe.** Dues stop **from the month after the 21st birthday**, also for officers. Seniors owe nothing. Advisors pay through eScribe, not the app.
- **The parent pays for a minor**; the parent and the minor both see the balance.
- Payment by **Stripe** (account later) or **bank transfer** to Фондация „Дьо Моле България“: IBAN BG88 UNCR 7000 1525 2181 44, BIC UNCRBGSF, УниКредит Булбанк АД. Reference `DM-<DeM ID>-<YYYY-MM>`. IBAN and bank details live in config and i18n, not in logic.
- Track who owes what: balance, arrears, reminders (notifications before the due date and when overdue).
- **Old debts** from the 2022–2026 ledger are imported, shown **separately**, and kept apart from the tracking that starts in January 2027.
- The **National Treasurer** has an oversight page (collected, to collect, arrears, by chapter and member). Admins and sysadmins have it too; chapter Treasurers see their chapter.
- Real member data exists only in production. Specs, seeds and tests use fictional people only.
- **Later answers of 2026-12-22 (binding):** the **old debts** are shown with their **actual numbers** from the ledger in a **separate column or view**, and the new tracking starts in January 2027; **overpaying and paying ahead** for future periods are allowed (the excess is credit), **but only up to the last chargeable month, the month of the 21st birthday included** (owner, Q5); **bank transfers are recorded by the sysadmin, the National Treasurer and a chapter Treasurer for his own chapter**; **suspended members get no new charges**; **everyone has exactly one chapter**; **a numbered receipt is required for every payment**, in Bulgarian and English, from the Foundation, meeting Bulgarian law (Закон за счетоводството чл. 7: issuer with ЕИК, number, date, payer, amount in EUR, purpose, period, payment method; sequential numbering; not a VAT invoice); dues are due on the **1st** of the period; payment records are kept **10 years**; **admins and sysadmins** have the oversight page, where "admin" is the Executive Officer (EO), the National Representative and the National Secretary.

## What M2f depends on and does not redefine

M2d is built before M2f and M2e after it; the names below are the specified ones (M2f.0 re-checks them against the merged code and records any rename; it does not re-derive them).

| From | M2f needs | Used for |
|---|---|---|
| M2d | `public.person_records` for every pre-loaded person (`id`, `dem_id`, `birth_date`, `member_type`, `chapter_id`, `claimed_user_id` null until the person claims, `is_fictional`), `internal.person_claim_state(p)` and `internal.person_effective_status(p)` (`members.status` for a claimed person, `active` for an unclaimed one imported as active). **A self-signup member has no `person_records` row**: the dues keys are `person_id` for registry people and `user_id` for members without one (a check: exactly one is set; see M2f.1) | The ledger is keyed by `person_records.id` (or the member's `user_id`), **not** only by the account: actives sign in in wave 3, and old debts exist for people who never signed in |
| M2d | `parent_child_links` (source `minor_claim` or the existing parent approval) and the under-18 rule (`DB_LIMITS.ADULT_AGE` 18) | The payer of a minor; who sees a child's balance |
| M2d | The automatic move to senior at 21 (`internal.senior_transition_run`, changes `member_type` only) | Not used for the dues stop (rule R3): dues read `birth_date` |
| M2d | `scripts/people-import` (the import script) and `person_restricted.ledger_import` (`LedgerImportV1`) | M2f.6 supplies `legacy-dues.ts`, which the script calls at two named call sites (see M2f.6) |
| M2c / M3 (role assignments; **not M2e**) | M2f is built **before** M2e, so no office terms exist. The Chapter Treasurer (`ch_treas`: `payment.read.chapter`, `payment.record`, chapter scope), the Chairman (`ch_chairman`: `payment.read.chapter`, read only) and the National Treasurer (`nat_treas`: all payments, national scope) are held through ordinary `role_assignments` rows that the sysadmin creates with `role.assign` (M2c.8). Role definitions: `apps/member/src/auth/roles.ts`, generated authz `supabase/migrations/20260101000900_authz_reference_*.sql`. **When M2e lands, an office term projects the same roles** (`role_assignments.source = 'office'`, M2e.1 point 4), so M2f changes nothing then. A Treasurer under 18 has the role from the same assignment path | `payment.read.chapter` and `payment.record` reach the holder through the role; M2f reads no offices, no minutes and no `office_terms`, and no M2f object may reference an M2e table |
| M4b | `internal.notify_users`, the outbox worker, the generated email templates, the `scheduled` function, the provider and sink pattern, `health` | Reminders, scheduling, webhook style |

## Rules every item follows

**R1 Money.** Integer cents (`bigint`, `check (amount_cents >= 0)` where a sign is not meant), currency fixed to `EUR`. TypeScript: `Cents = number` with `Number.isSafeInteger`; formatting only through `Intl.NumberFormat(locale, {style:'currency', currency:'EUR'})` (`8,00 €`). No floats in any calculation.

**R2 Periods.** Monthly = a calendar month, quarterly = Jan–Mar, Apr–Jun, Jul–Sep, Oct–Dec, yearly = a calendar year. The **due date is the first day of the period** (owner). A charge is generated `generate_ahead_days` (default 14) before its period starts. The first period is the one containing `start_month` (default `2027-01-01`).

**R3 Who owes, and for which months.** A person is charged for a month `m` (first day `m`) when **all** hold:
1. the person's member type is `active` (as of the generation date) and `internal.person_effective_status` is `active` (a **suspended** or expelled member gets **no new charges**; existing charges stay);
2. `m >= start_month` and `m >= month of activation` (a person who becomes active mid-month owes that whole month);
3. `m <= date_trunc('month', birth_date + interval '21 years')`, read through `internal.age_on` / `person_records.birth_date`, **never** through member type (M2d's switch to senior happens on the birthday; dues stop the month after);
4. the person has a DeM ID (without one they are listed as an exception and charged from their first month once it is set, back to `start_month`).

A person with **no birth date** is charged (rule 3 cannot be checked) and shown under "birth date missing" on the Treasurer overview. When a date arrives, months beyond the 21st-birthday month that were charged are **voided** with reason `age_out`.

**R4 Quarterly and yearly periods that cross the stop.** The charge is `round_half_up(period_amount * chargeable_months / period_months)` in integer arithmetic; a fully chargeable period costs exactly the configured period amount (24 and 96 with the placeholders, so no discount). A person who ages out after paying a yearly charge keeps a **credit** (Q5); nothing is refunded automatically.

**R5 Plan changes.** A plan is a cadence with `effective_from`. A change applies from the first month that has **no charge yet**. Until the next boundary of the new cadence (quarter start, year start) the person is charged **monthly** ("bridge months"). Rates are looked up at the period start and stored on the charge; a later rate change never alters an existing charge. No plan means monthly.

**R6 Ledger.** Two ledgers, `current` and `legacy`, **never summed implicitly**. Rows are **append-only** (`internal.deny_mutation` on update and delete); a correction is a voiding or reversing row. Current balance = non-void charges − valid `current` payments + `current` adjustments. Legacy balance = imported legacy charges − imported legacy payments − valid `legacy` payments + `legacy` adjustments. A payment is applied to the **oldest unpaid charge first** (cumulative allocation, computed in a view, not stored); overpayment is a credit that absorbs later charges. **Overpaying and paying ahead are allowed** (owner): a bank transfer of any amount is recorded as received, and the payer may start a card payment for the outstanding amount **plus up to 12 months ahead** (`dues_checkout_prepare`, `p_ahead_months`, amount computed in SQL from the rates); the excess sits as credit and is absorbed when the next charges are generated.

**R7 Overdue.** A charge is overdue from `greatest(due_date, reminders_from) + 1 day` while unpaid after allocation. `reminders_from` is a setting, **unset until the sysadmin sets it at launch** (Q2): before that date nothing is overdue and no reminder is sent.

**R8 Reminders.** Offsets from the due date: **−7, +3, +17, +31 days** (Q1), each sent once per charge (`dedupe_key = 'dues:' || charge_id || ':' || stage`). Recipients: the linked parents with accounts **and** the member, **at any age while the M2d link exists** (owner, Q9); otherwise the member. A person with no account gets no reminder (`notify_users` skips non-active users); the Treasurer overview counts them under "no account". Category: the existing `account` (Q10). Params only (amount, period, due date, reference, link), no free text.

**R9 Retention.** Accounting records are kept **10 years** after the entry date. Ledger rows are never deleted; the person reference is restricted (`on delete restrict`); receipts (R12) are kept with their payments. A GDPR erasure (M6) **pseudonymises** the person's contact fields; the ledger rows stay under the legal obligation (open question Q18 for counsel). M4b's `purge` job never touches `dues_*` tables.

**R10 Audit.** Every write is audited in the same transaction; metadata carries ids, cents and codes, never a name, email or free text. Chapter readers see entries for their chapter.

**R11 Card data.** None on our servers. Stripe's hosted Checkout takes the card; the app and the functions see only ids, amount and currency.

**R12 Receipts.** Every valid payment (bank transfer, cash, Stripe, current or old debts) gets **one numbered receipt**, issued in the same transaction (M2f.1 `dues_receipts`), numbered `DM-R-<YYYY>-<NNNNNN>` **sequentially and without gaps within a year** (a counter table `dues_receipt_counters (year, last_no)` locked `for update` in the issuing transaction; a sequence is not used because it skips numbers on rollback), never reused. Voiding a payment marks its receipt `cancelled` and keeps the number. The receipt is a **primary accounting document of the Foundation** carrying the details that the Accountancy Act (Закон за счетоводството, чл. 7) requires of a primary document, as the owner listed them: **the issuer with its ЕИК, the number, the date, the payer, the amount in euro, the purpose, the period and the payment method**, with sequential numbering. It is **not a VAT invoice**: the Foundation is not VAT-registered, which the accountant confirms (Q21). Shown as a printable page in Bulgarian and English (M2f.8).

## Done before the workflow (orchestrator)

### M2f.0 Verified facts and prerequisite edits (one commit on the milestone branch, before stage 1)

Record the SHA of the last M2f.0 commit as `M2F0_SHA` (M2f.1's checks use `--base $M2F0_SHA`).

**(V) Verify and write the facts here** (replace the assumptions above):
- **(V-a) M2d.** `git log` and `ls supabase/migrations | cut -c9-10 | sort -u`; re-check the names in "What M2f depends on" (`person_records`, `birth_date`, `claimed_user_id`, `internal.person_effective_status`, `parent_child_links`), the fictional DeM ID range (`990001` to `990999`, enforced by M2d's `noRealData` test), the persona members M2d seeds, and that `scripts/people-import/legacy-dues.ts` exists as M2d.3's stub with the two signatures of M2f.6.
- **(V-b) Role fallback (M2e is not merged).** `grep -n "ch_treas\|ch_chairman\|nat_treas" apps/member/src/auth/roles.ts` and the generated authz migration confirm the three roles and their `payment.*` grants as stated in "What M2f depends on"; the personas `chapter_treasurer` and `chapter_chairman` exist in `demoPersonas.ts` (or are built with `signInAsCustom`). If M2e has merged before M2f.0 runs, also confirm that its office projection yields the same roles and write the result here.
- **(V-c) M4b.** `ls supabase/functions`, `_shared/core`, the provider and sink pattern, `health`'s response shape, the `scheduled` function's job list and the schedule SQL in `supabase/ops`, the generated email templates (generator and its check mode), `supabase/contracts/functions.ts`, `functions:ci`, `functions:integration`, `test:e2e:db` names, `scripts/db-slot.sh` slots in use. If M4b names differ, use its names and update this spec.
- **(V-d) Band.** M4a took 91, M4b 92, M2d 93, M2i 98: this spec uses **95**, and M2e takes 94 after it (build order M2d, M2i, M2f, M2e, M2g; all database items on slot 8, one after another). Confirm with `ls supabase/migrations | cut -c9-10 | sort -u`; if 95 is taken use the next free band and edit this spec. Slot 8 must be free (`scripts/db-slot.sh down-all` first).
- **(V-e) Counts to recompute, never write as literals:** the repository count (16 in M4a, plus M2d and M2i additions; M2f adds one); `AUDIT_ACTIONS` and `ENTITY_TYPES` lengths; `PERMISSIONS.length`; `visibleAdminTabs` (unchanged: M2f adds no `/admin` tab); `SCHEMA_VERSION` (bump once, for the mock store).
- **(V-f) Helpers named in this spec exist:** `toCsv` (`domain/rules/csvWrite.ts`), `policy.canPayDues` (`auth/policy.ts`), `useCan`, `renderWithProviders({persona})`, `signInAsCustom`, `internal.age_on`, `internal.deny_mutation`, `internal.notify_users`, `internal.audience_with_permission`.

**(E) Edits, one owner (M2f.0 only):**
- **(E-a) Migration band and names.** `scripts/check-migrations.sh`: add `95` to `KNOWN_BANDS` (M2d and M2i added 93 and 98 on the same line: take the merged line; M2e adds 94 and M2g 96 later). Seed name: add `99_dues` to the seed regex (it sorts after every existing seed, `97_services` being M4b's; if the merged tree already uses 99, take the next free name and edit this spec). The seed inserts **its own `person_records` rows** (M2d has no SQL seed). pgTAP: add `^95_dues_[a-z0-9_]+\.sql$` to the test regex. `docs/milestones/M3.md` numbering table: one row (band 95, M2f dues, slot 8, seed `99_dues`, tests `95_dues_*`). `scripts/db-slot.sh` usage text if it names the items.
- **(E-b) Grants.** `apps/member/src/auth/permissions.ts`: remove `plannedPhase: 2` from `payment.read.all`, `payment.read.chapter`, `payment.record`, `payment.pay`. **One grant change:** `payment.read.all` at national scope for `nat_sec` (the National Secretary, an admin, reads the oversight page and records nothing); the Executive Officer (EO), the National Representative and the National Treasurer already hold it (`roles.ts`: `NATIONAL_LEAD`, `NAT_TREAS`). Every other grant stays (Q7 keeps the default). `auth/policy.test.ts` pins the new cell. Run `npm run db:gen` for the regenerated `supabase/generated/authz.json`, the generated pgTAP files and one new band-00 reference migration, as M2b did for helpdesk; `npm run db:gen:check` must then be clean.
- **(E-c) Audit vocabulary.** `domain/types/audit.ts` `AUDIT_ACTIONS` gains: `dues.plan_set`, `dues.rate_set`, `dues.settings_set`, `dues.run_completed`, `dues.payment_recorded`, `dues.payment_voided`, `dues.charge_adjusted`, `dues.legacy_imported`, `dues.receipt_issued`, `dues.checkout_started`, `dues.provider_event_applied`, `dues.provider_event_rejected`, `dues.exported`. `domain/types/common.ts` `ENTITY_TYPES` gains `payment`, `dues_charge`, `dues_plan`, `dues_setting`, `dues_receipt`. Matching labels in `i18n/en.json` and `bg.json` under `auditActions.*` and `entityTypes.*` (real Bulgarian). M2d and M2e add their own lines in the same files: take the merged file and append.
- **(E-d) Routes, nav, route access.** `lib/routes.ts`: `dues: '/dues'`, `duesOld: '/dues/old'`, `treasury: '/treasury'`, `duesReceipt: '/dues/receipt/:paymentId'` and `paths.dues({person})`, `paths.duesReceipt(paymentId)`, `paths.treasury({tab,chapter,person})`. `auth/routeAccess.ts`: `dues` needs `payment.pay`; `duesOld` the same; `treasury` opens with `payment.read.all` **or** `payment.read.chapter` (any scope); `duesReceipt` opens with `payment.pay`, `payment.read.all` or `payment.read.chapter` (the repository decides which receipts). Nav: "Dues" for payers, "Treasury" for readers, both outside `/admin`, with icons. Nobody else edits routes, guards or nav.
- **(E-e) Central i18n keys:** `nav.dues`, `nav.treasury`; `notifications` keys are **not** central (fragment `dues`, M2f.2).
- **(E-f) Registry.** `data/repositories/index.ts` and `data/registry.ts` gain `dues` (the interface file itself is M2f.2's); `data/supabase/index.ts` gains the stub that M2f.7 fills.
- **(E-g) Config files:** `apps/member/src/config/foundation.ts` skeleton (M2f.2 fills it), `.env.example` gains `VITE_PAYMENTS_STRIPE=off`.
- **(E-h) `SCHEMA_VERSION`** bump by **one**, from M2i's 12 to **13** (`BASELINE_SCHEMA_VERSION` 12); items never bump it (M2e then takes it to 15 and M2g to 17).

## Work items (built by the `build-milestone` workflow)

| Stage | Items | Why |
|---|---|---|
| 1 | M2f.1 `dues-db`, M2f.2 `dues-domain` | Disjoint trees (`supabase/` vs `apps/member/src` domain, mock, hooks). M2f.2 codes against the **RPC names and row shapes written in this spec**; the Supabase adapter comes in stage 3. M2f.1 uses Postgres slot 8. |
| 2 | M2f.3 `payer-pages`, M2f.4 `treasury`, M2f.5 `payments-edge`, M2f.6 `legacy-loader`, M2f.8 `receipts` | M2f.3 and M2f.4 need M2f.2's repository, mock and hooks and own disjoint feature folders and fragments. M2f.5 and M2f.6 need M2f.1's SQL and touch only `supabase/functions` and `scripts/people-import/legacy-dues*`; M2f.8 owns `features/receipts` and its fragment. M2f.5 may start one full stack (slot 9). |
| 3 | M2f.7 `adapter` | Needs M2f.1 (RPCs), M2f.2 (interface and mock) and M2f.5 (checkout function). Starts one full stack (slot 9). |

Workflow `items` argument (the `__M2F0_SHA__` token is replaced by the orchestrator with `M2F0_SHA`, as in M4b):

```js
[
  {id:'M2f.1',slug:'dues-db',title:'Dues ledger in the database (band 95)',stage:1,
   extra:'export DM_SLOT=8. Read CLAUDE.md, docs/milestones/M3.md sections "Conventions every M3 domain builder follows", "RPC pattern", "Audit helper usage" and "Notify helper usage", and your section (heading M2f.1 in docs/milestones/M2f.md). Your DB slot is 8: export DM_SLOT=8 before every scripts/db-slot.sh or npm run db:* call; never touch another slot. Add files only in your band 95 (supabase/migrations/2026010195*), the seed supabase/seeds/99_dues.sql, your pgTAP files supabase/tests/database/95_dues_*.sql, supabase/contracts/dues.ts, supabase/tests/shape-manifests/dues.json if db:shape requires it, and the generated supabase/generated/* files, which you change only by running npm run db:gen (the check must show no other diff). Run scripts/check-migrations.sh --base __M2F0_SHA__ --band 95 --lint. Never edit an applied migration, apps/member, package.json, package-lock.json, an existing seed or an existing pgTAP file. End with scripts/db-slot.sh down, also when you give up. Commit early.',
   checks:'export DM_SLOT=8 && scripts/db-slot.sh up && scripts/db-slot.sh reset && scripts/db-slot.sh reset && scripts/db-slot.sh test && npm run db:gen:check && npm run db:types && npm run db:types:check && npm run db:shape && scripts/check-migrations.sh --base __M2F0_SHA__ --band 95 --lint && npm test -w @demolay-bg/supabase && scripts/db-slot.sh down'},
  {id:'M2f.2',slug:'dues-domain',title:'Dues domain, config, repository and mock',stage:1},
  {id:'M2f.3',slug:'payer-pages',title:'Payer pages: /dues and /dues/old',stage:2},
  {id:'M2f.4',slug:'treasury',title:'Treasury oversight pages',stage:2},
  {id:'M2f.5',slug:'payments-edge',title:'Payment provider, Stripe adapter, checkout, webhook, daily job',stage:2,
   extra:'Read your section (heading M2f.5 in docs/milestones/M2f.md). Start at most one full stack: export DM_STACK=full DM_SLOT=9, then scripts/db-slot.sh up, scripts/db-slot.sh reset and npm run stack:prepare; stop it with scripts/db-slot.sh down also when you give up; never touch another slot. Never pipe a check into tail. Commit early.',
   checks:'npm run functions:ci'},
  {id:'M2f.6',slug:'legacy-loader',title:'Old-debts derivation and loader for the import script',stage:2,
   extra:'Read your section (heading M2f.6 in docs/milestones/M2f.md). Fictional fixtures only; never read or write a real file. You own scripts/people-import/legacy-dues.ts and its test and fixtures only. Commit early.'},
  {id:'M2f.8',slug:'receipts',title:'Numbered payment receipt page',stage:2},
  {id:'M2f.7',slug:'adapter',title:'Supabase dues repository and full-stack flows',stage:3,
   extra:'Read your section (heading M2f.7 in docs/milestones/M2f.md). Start at most one full stack: export DM_STACK=full DM_SLOT=9, then scripts/db-slot.sh up, scripts/db-slot.sh reset and npm run stack:prepare; stop it with scripts/db-slot.sh down also when you give up. Run Playwright with --workers=2. Never pipe a check into tail. Commit early.',
   checks:'export DM_STACK=full DM_SLOT=9 && scripts/db-slot.sh up && scripts/db-slot.sh reset && npm run stack:prepare && (npm run functions:integration && npm run test:e2e:db -- --workers=2 dues; rc=$?; scripts/db-slot.sh down; exit $rc)'}
]
```

Every agent passes `model: 'sonnet'`. The complete args object (`repo`, `milestone`, `spec`, `branch`, `diffBase`, `checks`, `e2e` are required; the workflow throws when one is missing):

```js
{
  repo: '/Users/georgeboyadjiev/Developer/my-demolay-bulgaria',
  milestone: 'M2f',
  spec: 'docs/milestones/M2f.md',
  branch: 'milestone/M2f-dues',
  diffBase: 'main',
  workdir: '.claude/worktrees/milestone-M2f',
  portBase: 5610,
  checks: 'export VITEST_MAX_WORKERS=3 && npm run typecheck && npm run lint && npm run format:check && npm test',
  e2e: 'CI= npm run test:e2e -- --workers=2 dues',
  maxFindingsPerLens: 3,
  items: [/* the items array above */],
  lenses: [/* the lenses array below */],
}
```

`portBase` **5610** (moved from the earlier proposal 5600 so that the integration and fix agents, `portBase` − 10 and − 9, stay clear of the sibling ranges) is unused by M2a to M4b (4300 to 5391) and by the siblings (M2d 5410, M2e 5510, M2g 5710); item ports are `portBase` + the item number, the integration and fix agents `portBase` − 10 and − 9. `e2e` runs the dues specs only; the orchestrator runs the full `CI= npm run test:e2e` once on the integrated branch. Only M2f.1 uses DB slot 8; M2f.5 and M2f.7 use full-stack slot 9. `scripts/db-slot.sh down-all` runs before the workflow, between stages and after it, also on failure. **Before the run**, `milestone/M2f-dues` carries the committed M2f.0 work and this spec file.

`lenses` argument (one agent per lens, two refuters per finding, read-only):

```js
[
  {key:'money-correctness', focus:'Cents are integers everywhere (no float, no rounding except round_half_up in R4); charges follow R2 to R5 exactly: the 21st-birthday month is the last chargeable month, a person with no date of birth is charged and flagged, a person with no DeM ID is not charged, quarterly and yearly proration, bridge months, rates stored on the charge; allocation is oldest-first; legacy and current ledgers are never summed; generation and reminders are idempotent and take an as_of date; no now() (internal.now()).'},
  {key:'authorization', agentType:'rls-auditor', focus:'Every read and write is enforced in SQL and in the mock repository, never only in screens. Payers see only their own and linked children dues; chapter readers only their chapter; payment.read.all nationally; payment.record in scope, void, adjust and write-off national only; rates and settings need system.manage; a seniors/advisor sees only their old debts; a parent never sees another family; unauthenticated and other roles get nothing; service functions are revoked from public, anon and authenticated.'},
  {key:'payments-security', agentType:'rls-auditor', focus:'No card data anywhere. Checkout amount is computed in SQL from the ledger, never taken from the client; the webhook verifies the Stripe-Signature HMAC with a constant-time compare and a five-minute tolerance, is idempotent on the event id, rejects amount, currency or session mismatches into dues_provider_events and alerts the Treasurer, never trusts metadata for the amount; provider disabled means no button and a refusal from the function; keys only in function secrets, never VITE_ variables or the bundle; CORS and rate limits as M4b.'},
  {key:'privacy', focus:'Audit metadata, notifications, logs, CSV names, error messages carry no email, phone, address or free text; CSV export is formula-safe, capped at 5000 rows, audited and limited to the reader scope; reminders go only to the payer set of R8 and never to a person without an account; chapter readers do not see other chapters; the old-debts unmatched table is sysadmin-only; ledger rows are append-only and pseudonymisation does not break balances; seeds contain only fictional people (example.test, +359 000 000 xxx, DeM IDs 990001 to 990999).'},
  {key:'i18n-brand', agentType:'i18n-brand-reviewer', focus:'Every string in bg and en with real Bulgarian (not literal translation), fragments dues, duesPage, treasury have equal keys, money formatted with Intl and the active locale, the Foundation legal name and bank labels come from config and i18n, no hard-coded IBAN outside config/foundation.ts, DeMolay brand rules in docs/DESIGN-SYSTEM.md, raw codes never shown.'},
  {key:'a11y-mobile', agentType:'a11y-mobile-reviewer', focus:'Tables become cards at 390 px, no horizontal scroll at 320, 44 px targets, balances and status never by colour alone, the IBAN and reference have copy buttons with a live-region confirmation and are selectable text, dialogs trap and return focus, error summaries focus the first invalid field, the child selector for parents is a labelled select, the disabled card button explains why, WCAG 2.2 AA beyond axe.'},
  {key:'tests', focus:'Boundary tests exist for each rule R2 to R8 (birthday months 20y11m, 21y0m on the 1st and on the last day of a month, 29 February, no birth date, mid-month activation, plan change, rate change, as_of in the past), permission edges per persona (member, parent, ch_treas, ch_chairman, nat_treas by custom grants, exec_director, sysadmin, senior, advisor), webhook replay and mismatch, duplicate payment, mock and SQL parity on the golden fixture, axe on every new page in both languages.'},
  {key:'sql-quality', agentType:'rls-auditor', focus:'Only for M2f.1: band 95 files, security definer with search_path pinned, internal.now(), grants as specified, RLS enabled and forced on every new table, deny_mutation on the append-only tables, require_audit registered, rows locked where two writers race (payment recording, provider events), seed 99_dues only adds fictional rows and lint_allow entries, two consecutive resets plus test green, no create extension, no dm.seeding outside seeds.'},
  {key:'mock-contract', focus:'The mock is the contract the Supabase adapter copies: for each DuesRepository method the mock equals the SQL function in validation order, error codes and keys, return shapes, paging caps, audit rows and notification shapes; the golden fixture produces equal charges and balances in TypeScript and SQL.'}
]
```

---

### M2f.1 `dues-db`: the dues ledger in the database (stage 1)

**Item id:** M2f.1. **Slug:** `dues-db`. **Item branch:** `m2f/dues-db`. **Slot:** 8. **Band:** 95 (migrations `2026010195NNNN_dues_<object>.sql`, one object per file, append only). **Seed:** `supabase/seeds/99_dues.sql`. **pgTAP:** `supabase/tests/database/95_dues_*.sql`. **Contracts:** `supabase/contracts/dues.ts`.

**Tables** (all RLS enabled and forced; no `authenticated` grant on writes; reads through the RPCs below; each table keyed by a person has `person_id uuid references public.person_records (id) on delete restrict` and, for a member who signed up without a registry record, `user_id uuid references public.members (user_id) on delete restrict`; a check requires exactly one of the two; `internal.dues_subject(person_id, user_id)` resolves both for the helpers):

| Table | Columns (besides `id uuid pk`, `created_at`) | Rules |
|---|---|---|
| `dues_settings` | single row (`id boolean pk default true check (id)`); `start_month date` (first of month, default `2027-01-01`), `generate_ahead_days smallint` (14), `reminder_offsets smallint[]` (`{-7,3,17,31}`), `reminders_from date null`, `updated_by`, `updated_at` | Only `dues_set_settings` writes; audited |
| `dues_rates` | `effective_from date`, `monthly_cents`, `quarterly_cents`, `yearly_cents` (integers ≥ 0), `created_by` | Append-only; seed row `2027-01-01`: 800, 2400, 9600 |
| `dues_plans` | `person_id`, `cadence` (`monthly`,`quarterly`,`yearly`), `effective_from date`, `chosen_by` (user id) | Append-only history; current = latest |
| `dues_charges` | `person_id`, `cadence`, `period_start`, `period_end`, `due_date`, `months_charged smallint`, `rate_id`, `amount_cents`, `state` (`open`,`void`), `void_reason`, `run_id` | Unique `(person_id, period_start)` where `state='open'`; a trigger refuses overlapping open periods for one person (no exclusion constraint: `create extension` is baseline-only); update only to void; never deleted |
| `dues_payments` | `person_id`, `ledger` (`current`,`legacy`), `method` (`bank_transfer`,`cash`,`stripe`), `amount_cents > 0`, `received_on date`, `reference text`, `provider_session_id null`, `provider_ref null`, `paid_by` (user id, null when recorded by a treasurer), `recorded_by` (user id, null for the provider), `note` (≤ 200), `state` (`valid`,`void`), `void_reason` | Update only to void; duplicate guard |
| `dues_adjustments` | `person_id`, `ledger`, `kind` (`waiver`,`correction`,`write_off`,`refund`), `delta_cents` (negative lowers what is owed), `reason_code`, `note` (≤ 200), `created_by` | Append-only |
| `dues_legacy_entries` | `person_id`, `year smallint null`, `kind` (`opening`,`charge`,`payment`), `amount_cents > 0` (EUR), `original_minor bigint`, `original_currency` (`EUR`,`BGN`), `source_note` (≤ 200), `import_batch uuid`; check: `opening` has no year, `charge` and `payment` have a year 2022 to 2026 | Append-only; written only by `service_dues_import_legacy`. The **actual numbers** of the ledger (`original_minor` with its currency) are shown next to the EUR figure (Q17) |
| `dues_legacy_unmatched` | `import_batch`, `row jsonb`, `reason` | **Sysadmin-only**; holds ledger rows that matched no person, so nothing is dropped |
| `dues_runs` | `run_date date unique`, `charges_created`, `charges_voided`, `reminders_sent`, `skipped_no_account`, `skipped_no_dem_id` | Job log; one row per UTC day |
| `dues_reminders` | `charge_id`, `stage smallint`, `sent_at` | Unique `(charge_id, stage)` |
| `dues_provider_sessions` | `person_id`, `ledger`, `amount_cents`, `currency` (`EUR`), `reference`, `state` (`pending`,`paid`,`expired`,`rejected`), `provider`, `provider_session_id null`, `created_by`, `expires_at` | Service and definer RPCs only |
| `dues_provider_events` | `provider_event_id text unique`, `type`, `session_id null`, `state` (`applied`,`ignored`,`rejected`), `reason`, `amount_cents null` | Idempotency for the webhook; no payload stored |
| `dues_receipts` | `payment_id` (unique, `on delete restrict`), `number text` (unique, `DM-R-<YYYY>-<NNNNNN>` from the locked counter table `dues_receipt_counters`, gapless within a year), `issued_at`, `purpose` (`dues` or `old_debts`), `period_from date null`, `period_to date null` (the periods the payment is applied to by the oldest-first allocation at issue time; null for pure credit), `state` (`valid`,`cancelled`), `cancelled_at` | Append-only except the cancel; issued in the same transaction as the payment (R12); a void payment cancels its receipt, the number is never reused |

**Views** (security invoker over the tables, no direct grants): `dues_balances_v(person_id, ledger, charged_cents, paid_cents, adjusted_cents, balance_cents)` and `dues_charge_status_v(charge_id, person_id, due_date, amount_cents, paid_cents, outstanding_cents, is_overdue)` implementing the oldest-first allocation (R6) and R7 with the `as_of` taken from `internal.now()` (the SQL functions below take an explicit `p_as_of` for tests).

**RPCs** (`p_request_id uuid default null` last on audited ones; errors `PT403` with a reason, `PT404` for invisible, `PT409`, `PT422`; helpers `app.can_view_dues(person)` and `app.can_record_dues(person)` built on the foundation `can*` family and M2d's parent link; they never read member type for access):

| RPC | Caller and permission | Behaviour |
|---|---|---|
| `dues_my_overview(p_person uuid default null)` | the person's account, or a linked parent (`payment.pay`) | Settings (start month, rates, `reminders_from`), plan, balances per ledger, the 24 latest charges with status, the 24 latest payments, next unpaid charge and its **reference**, `owes_dues` (false for seniors, advisors, 21+), `payer_is` |
| `dues_set_plan(p_person, p_cadence, p_request_id)` | payer | Inserts a plan with `effective_from` by R5; audit `dues.plan_set` |
| `dues_overview(p_chapter uuid default null, p_from date, p_to date)` | `payment.read.all` (any chapter) or `payment.read.chapter` (own) | Charged, collected, to collect (outstanding), arrears, counts (paid up, in arrears, no account, birth date missing, no DeM ID), by chapter; legacy totals returned in a **separate** object |
| `dues_members(p_filter jsonb, p_limit, p_offset)` | same | Rows: person ref (display name, DeM ID: **a chapter Treasurer reads the names of the people of the own chapter, unsigned people included, only through this RPC**), chapter, cadence, balance, arrears, **old-debt balance in its own field `legacyBalanceCents`, never added to the others**, last payment date, account state; `p_limit` ≤ `app.limit('DUES_PAGE_MAX')` (50); filters: chapter, state, search by DeM ID or name |
| `dues_person_ledger(p_person)` | same, in scope | Charges, payments, adjustments, legacy entries for the Treasurer drawer |
| `dues_record_payment(p_person, p_ledger, p_method, p_amount_cents, p_received_on, p_reference, p_note, p_confirm_duplicate, p_request_id)` | `payment.record` in the person's chapter, nationally, or system | Rejects `amount ≤ 0`, a `received_on` in the future, a `stripe` method; a payment with the same person, amount, date and reference is `PT409 duplicate_payment` unless confirmed; locks the person row; **issues the receipt** (`dues.receipt_issued`, same transaction); audit `dues.payment_recorded`; notifies the payer set with `dues.notifications.paymentRecorded` (with the receipt number). Any amount is accepted (overpayment becomes credit). Who may record: the sysadmin, the National Treasurer (`payment.record` national) and a chapter Treasurer for the own chapter |
| `dues_void_payment(p_payment, p_reason, p_request_id)` | `payment.record` at **national** or system | Marks void, keeps the row; audit `dues.payment_voided` |
| `dues_adjust(p_person, p_ledger, p_kind, p_delta_cents, p_reason_code, p_note, p_request_id)` | `payment.record` at **national** or system | Waiver, correction, write-off, refund; audit `dues.charge_adjusted` |
| `dues_set_rates(...)`, `dues_set_settings(...)` | `system.manage` | New rate row; start month, ahead days, offsets, `reminders_from`; audits `dues.rate_set`, `dues.settings_set` |
| `dues_export(p_kind text, p_filter jsonb)` | `payment.read.all` or `payment.read.chapter` | `balances` or `payments`, at most 5000 rows, scope-limited; audit `dues.exported`; the browser builds the CSV |
| `dues_receipt_get(p_payment)` | the payer set of the payment's person, or `payment.read.*` / `payment.record` in scope | The receipt data: number, state, issue date, amount, currency, method, ledger and `purpose`, `period_from`/`period_to`, reference, payer display name and DeM ID, chapter name. The Foundation's name, registration number and address come from `config/foundation.ts` and i18n, not SQL. Refuses anyone else (`PT404`) |
| `dues_checkout_prepare(p_person, p_ledger, p_ahead_months, p_request_id)` | payer | Computes the outstanding amount of the ledger in SQL **plus `p_ahead_months` (0 to 12) of the person's plan at the current rates**; refuses a total of 0, inserts a pending session, returns `{sessionId, amount_cents, currency, reference}`; audit `dues.checkout_started` |

**Service functions** (security definer, `search_path` pinned, `revoke … from public, anon, authenticated`, `grant execute … to service_role`, in `tests.lint_allow`):
- `service_dues_run_daily(p_as_of date default internal.now()::date)`: for every eligible person (R3) generates the charges due within `generate_ahead_days` (R2, R4, R5), voids charges that R3 now forbids (`age_out`, `not_active`), then sends the reminders of R8 through `internal.notify_users` (skipped entirely while `reminders_from` is unset). Idempotent (unique keys, `dues_runs.run_date`). One `dues.run_completed` audit row per run covers its inserts (the `require_audit` guard); metadata is counts only.
- `service_dues_session_attach(p_session, p_provider_session_id)`.
- `service_dues_provider_event(p_event_id, p_type, p_provider_session_id, p_amount_cents, p_currency, p_provider_ref)`: inserts into `dues_provider_events` first (a duplicate id returns `ignored`); `applied` only when the session is `pending`, the amount equals the session amount, the currency is `EUR`; then inserts the `stripe` payment in the session's ledger and audits `dues.provider_event_applied`; any mismatch is `rejected` (audit `dues.provider_event_rejected`, notify the audience with `payment.record` at national scope and the sysadmins with `dues.notifications.eventRejected`). A refund event is `ignored` with reason `refund_manual` and the same alert.
- `service_dues_import_legacy(p_batch jsonb)`: rows `{demId, year|null, kind, amountMinor, currency, note}` (keyed by **DeM ID**: SQL resolves `person_records.dem_id`, or `person_records.import_key` (`ledger-row-<n>`) for a person created without one (M2d Q5); EUR cents are computed from `amountMinor`, with BGN converted at the fixed rate 1.95583 and rounded half up, the original kept) into `dues_legacy_entries`, rows with an unknown DeM ID (`demId` and kind only, no names) into `dues_legacy_unmatched`, audit `dues.legacy_imported` (counts only), idempotent on `(import_batch, person_id, year, kind, amount_cents)`.

**Seed `99_dues`:** fictional people only: it inserts **its own `person_records` rows** (`is_fictional = true`, DeM IDs `990101` to `990140`, inside M2d's fictional range; email `@example.test`, phone `+359 000 000 xxx`) and links the persona members through `claimed_user_id`. Cover: a minor with a parent (`parent_child_links`), an adult active, an active who turns 21 in the seeded month, an active with no birth date, a suspended member, a senior with old debts, an advisor, a person with no account, a self-signup member with no registry record, monthly, quarterly and yearly plans, an overpayment and a pay-ahead, a duplicate-payment case, a legacy ledger for four people (opening debt, two years each, one in leva), receipts for every seeded payment; `reminders_from` set to a fixed past date; lint_allow rows. Tests never use the real clock: every function takes `p_as_of`.

**pgTAP files:** `95_dues_privs_shapes`, `95_dues_rls`, `95_dues_periods` (R2 to R5 boundaries), `95_dues_generate` (idempotent twice, voids on age-out), `95_dues_allocation` (oldest first, credit, ledgers never summed), `95_dues_payments` (record, duplicate, void, scope), `95_dues_plans`, `95_dues_provider_events` (applied, replay, mismatch, refund), `95_dues_reminders` (offsets, dedupe, recipients, no account, `reminders_from` unset), `95_dues_legacy`, `95_dues_receipts` (one receipt per payment, numbers unique and gapless per year, two concurrent payments get two numbers, void cancels, the legal fields are all present, access), `95_dues_ahead_credit` (overpayment, pay ahead, credit absorbs the next charge), `95_dues_append_only`, `95_dues_audit`.

**Acceptance criteria:**
1. Two consecutive `reset` plus `test` are green on slot 8; `npm run db:gen:check`, `npm run db:shape`, `npm run db:types:check`, `scripts/check-migrations.sh --base $M2F0_SHA --band 95 --lint` and `npm test -w @demolay-bg/supabase` pass; `45_notify.sql`, `10_privileges.sql` and M2d's and M2e's tests pass unchanged.
2. A person born 15 April 2006 is charged for April 2027 and not for May 2027; born on the 1st or the last day of a month, the same month rule holds; 29 February follows `internal.age_on`; no date of birth is charged and counted under "birth date missing".
3. A quarterly charge for a person who ages out in the second month is `round_half_up(2400 * 2 / 3)` = 1600; a fully chargeable quarter is exactly 2400 and a year 9600.
4. `service_dues_run_daily` twice for the same date creates nothing the second time and sends no second reminder; with `reminders_from` unset it sends none.
5. A minor's reminders reach the linked parents and the member; an unclaimed person gets none and is counted.
6. A chapter Treasurer cannot read, record for or export another chapter; cannot void or adjust anything; a payer cannot read another family; a senior's overview shows `owes_dues = false` and only legacy data.
7. A replayed provider event changes nothing; an amount or currency mismatch is `rejected` and alerts.
8. A payment of any amount, including more than owed and ahead of the charges, is recorded and the excess is credit; every payment has exactly one receipt; a suspended member gets no new charge. `update` and `delete` on every append-only table raise; `dues_*` tables are untouched by M4b's `purge`.

---

### M2f.2 `dues-domain`: types, rules, config, repository and mock (stage 1)

**Files owned:** `apps/member/src/domain/types/dues.ts`, `domain/schemas/dues.ts`, `domain/rules/dues.ts` (+ tests), `config/foundation.ts`, `data/repositories/duesRepository.ts`, `data/mock/repositories/duesRepository.ts` (+ tests), `data/mock/seed/dues.ts`, `data/hooks/dues.ts`, `i18n/fragments/dues.{en,bg}.json` (shared labels, errors, notification templates: top-level key `dues`). The registry and `SCHEMA_VERSION` edits are M2f.0's.

**Domain (pure TypeScript):**
- Types: `Cents`, `Cadence`, `Ledger`, `PaymentMethod`, `DuesPlan`, `DuesCharge` (with `status: 'paid'|'partial'|'unpaid'|'overdue'|'void'`), `DuesPayment`, `DuesAdjustment`, `DuesOverview`, `MemberDuesRow`, `PersonLedger`, `LegacyEntry`, `Receipt`, `PaymentProviderState` (`'disabled'|'ready'`).
- Rules (`domain/rules/dues.ts`, every function takes `asOf`): `periodFor(cadence, month)`, `chargeableMonths(dob, activeFrom, month)` (R3), `chargeAmount(rate, cadence, months)` (R4, `round_half_up`, integers), `nextCharges(person, plan, rates, charged, asOf)` (R2, R5), `allocate(charges, payments, adjustments)` (R6), `isOverdue(charge, remaining, remindersFrom, asOf)` (R7), `reminderStages(charge, offsets, asOf)` (R8), `bankReference(demId, month)` (`DM-<demId>-<YYYY-MM>`; a quarterly or yearly charge uses its **first month**; old debts use `DM-<demId>-OLD`), `parseBankReference(text)` (accepts `DM-` + 4 to 10 digits + `-YYYY-MM` or `-OLD`, case and spacing tolerant, returns null otherwise), `ibanGroups(iban)`, `isValidIban(iban)` (mod 97; the configured IBAN must pass), `receiptNumberPattern`.
- `config/foundation.ts`: `FOUNDATION_PAYMENT_DETAILS = { holder: 'Фондация „Дьо Моле България“', iban: 'BG88UNCR70001525218144', bic: 'UNCRBGSF', bankKey: 'dues.bank.unicredit' }` and the bank name in i18n (`УниКредит Булбанк АД` / `UniCredit Bulbank`); the Foundation's receipt identity (legal name, registration number `ЕИК 207264054`, address: гр. София, п.к. 1680, р-н Красно село, ж.к. Борово, ул. Невестина скала № 16) sits in the same file and i18n. Nothing else in the code names the IBAN. Stripe state comes from `import.meta.env.VITE_PAYMENTS_STRIPE` (`on`/`off`) **and** the `paymentProvider` field of the overview (the server is the authority).
- Schemas (zod): `recordPaymentSchema` (amount in cents from a euro input parsed without floats: `"8,50"` and `"8.50"` both mean 850; more than two decimals refused), `adjustSchema`, `ratesSchema`, `settingsSchema`, `planSchema`.

**Repository interface `DuesRepository`** (each method names the RPC it maps to): `myOverview(person?)`, `setPlan(person, cadence)`, `overview({chapterId?, from, to})`, `members(query)`, `personLedger(person)`, `recordPayment(input)`, `voidPayment(id, reason)`, `adjust(input)`, `setRates(input)`, `setSettings(input)`, `exportRows(kind, filter)` → rows, `checkoutPrepare(person, ledger, aheadMonths)`, `receipt(paymentId)` → `Receipt` (`dues_receipt_get`), `startCheckout(sessionId)` → `{url}` (mock returns a local fake URL or throws `providerDisabled`). The **mock** reproduces M2f.1 exactly: it runs `service_dues_run_daily` as a pure function on its store when time advances in tests (an injected clock, `lib/clock.ts`), applies every permission and scope check of M2f.1 **before any read or write**, audits into the mock audit store with the same codes, and notifies through the mock notification store.

**Hooks:** `useMyDues(person?)`, `useSetPlan()`, `useDuesOverview(query)`, `useDuesMembers(query)`, `usePersonLedger(person)`, `useRecordPayment()`, `useVoidPayment()`, `useAdjust()`, `useDuesSettings()`, `useSetRates()`, `useSetSettings()`, `useExportDues()`, `useStartCheckout()`, `useReceipt(paymentId)`. Invalidation: any write invalidates `myDues`, `duesOverview`, `duesMembers` and `personLedger` for the person.

**Seed (mock):** the same fictional cases as M2f.1's seed, with the same DeM IDs, so the golden fixture can be shared (`supabase/fixtures/dues.golden.json`, written by M2f.1 from SQL and read by the mock parity test).

**Acceptance criteria:**
1. The rule tests cover each boundary in the `tests` lens, every one with an explicit `asOf`; `isValidIban(FOUNDATION_PAYMENT_DETAILS.iban)` is true and no other source file contains the IBAN (a test greps `src`).
2. The mock refuses, with the SQL error keys, what M2f.1 refuses (scope, void and adjust at national only, duplicate payment, zero amount, future date).
3. The golden fixture gives equal charges and balances in the mock and in SQL.
4. No amount in any module is a float; `chargeAmount` never returns a non-integer (property test over rates and months).
5. `fragments/dues` has equal bg and en keys; a test checks every `dues.*` error and notification key used by M2f.1 and M2f.5 exists.

---

### M2f.3 `payer-pages`: `/dues` and `/dues/old` (stage 2)

**Routes:** `/dues?person=<id>` (guard `payment.pay`), `/dues/old?person=<id>`. **Files owned:** `features/dues/` (pages, components `BalanceCard`, `ChargeList`, `PaymentHistory`, `PlanForm`, `HowToPay`, `BankDetails`, `CardPayButton`, `ChildSelect`), `i18n/fragments/duesPage.{en,bg}.json`, `e2e/dues-payer.spec.ts`.

**Behaviour:**
- **Who sees what.** A member sees their own page. A parent sees a **child selector** (a labelled select, shown when more than one child) and the child's balance, charges and payments; a minor and the parent see the same balance. Seniors and advisors open the page and see "You owe no dues in the app" (advisors: "Advisors pay through eScribe"), plus the **old debts** link when they have a legacy balance.
- **Before January 2027** (`start_month` in the future): a notice "Dues start in <month>", the plan form, the bank details; no balance.
- **Balance card:** current balance, arrears (overdue part, with the number of overdue periods), next due date, and a credit line when the balance is negative. Status words and icons, not colour alone.
- **Charges and payments:** the last 24 of each, as cards on phones and a table on wider screens (`DataTable`), with period, due date, amount, status; payments with date, method, amount.
- **Plan:** a radio group Monthly / Quarterly / Yearly with the amount of each from the configured rates (`8,00 €`, `24,00 €`, `96,00 €` today), a sentence saying a change applies from the first month not yet charged and monthly charges bridge to the next quarter or year start (R5).
- **How to pay:** (1) **Card** (Stripe): a button "Pay <amount> by card" calling `useStartCheckout`; disabled with the explanation "Card payment is not available yet" while the provider is `disabled` or the outstanding amount is 0; a small "also pay ahead" select (0, 1, 3, 6 or 12 months) adds the next periods to the amount (`aheadMonths`; the amount shown is the server's); opens the hosted page in the same tab; the return URL shows a status message ("Payment received", or "We are confirming your payment" until the webhook arrives, polled for up to 60 seconds with `role="status"`). (2) **Bank transfer:** holder, IBAN (grouped in fours), BIC, bank, the **reference** `DM-<DeM ID>-<YYYY-MM>` of the oldest unpaid charge, each with a copy button (live-region confirmation, selectable text), and a note: "Use this reference so the Treasurer can match your payment. It is recorded after the Treasurer sees it in the bank."
- **Receipts:** each payment in the history has a "Receipt" link to `/dues/receipt/:paymentId` (M2f.8).
- **`/dues/old`:** the legacy balance with the **actual numbers from the ledger** (the opening debt and, per year, due and paid, in the ledger's own currency beside the EUR figure), the per-year entries (year, charged, paid) and the payments or adjustments made since, clearly titled "Old debts (2022–2026)" with the note that it is kept apart from current dues; the same how-to-pay block with the reference `DM-<DeM ID>-OLD`. Shown only when a legacy ledger exists for the person.
- Parents never see a person who is not their linked child; a link to a missing person shows the not-found page.

**Per persona:** `active_member` (own), `parent` (child selector, pays for the child), a senior with old debts (old debts only), an advisor (nothing owed), `sysadmin`, `chapter_treasurer` and `national.officer.demo` (no nav item, route refused).

**Acceptance criteria:** balances and statuses equal the mock repository; the reference equals `bankReference` and the copy buttons announce success; the card button is disabled with a reason while the provider is disabled and never sends an amount; the page is usable at 320 px with no horizontal scroll; Bulgarian and English render with `Intl` money.

**Unit tests (Vitest + Testing Library + axe, both languages):** one test per page and persona above; plan change; the copy buttons; the disabled card state; the "dues start in" state; the senior and advisor states; the parent selector.

**E2E `dues-payer.spec.ts`:** a member opens `/dues`, changes the plan, copies the reference; a parent switches child; a senior opens `/dues/old`; no console errors; 390 px and desktop projects.

---

### M2f.4 `treasury`: oversight pages (stage 2)

**Route:** `/treasury?tab=overview|members|payments|old|settings&chapter=&state=&q=&from=&to=&person=<id>&page=` (guard: `payment.read.all` or `payment.read.chapter`). **Files owned:** `features/treasury/`, `i18n/fragments/treasury.{en,bg}.json`, `e2e/dues-treasury.spec.ts`.

**Behaviour:**
- **Overview:** collected, to collect, arrears for the selected months (default: the current year to date), counts (paid up, in arrears, no account, birth date missing, no DeM ID), and a **by chapter** table for national readers (a chapter reader sees only their chapter, with no chapter filter). **Old debts totals are a separate card**, never added into the figures.
- **Members:** the `dues_members` table with search and filters; row opens a drawer (`person` search param) with the person's ledger (charges, payments, adjustments, legacy entries). Export "Balances (CSV)".
- **Payments:** the journal of payments in scope, and the **Record payment** dialog (`payment.record` in scope only; each payment row also has a "Receipt" link): paste or type the bank reference to pre-fill the person and period (`parseBankReference`; optional, a person can also be found by DeM ID or name), amount, date received, method (bank transfer, cash), apply to **current** or **old debts**, note (200 characters, with a hint not to enter personal data). A possible duplicate asks for confirmation. Void a payment and the adjustments (waiver, correction, write-off, refund) are offered **only to national `payment.record` holders and sysadmins**. Export "Payments (CSV)".
- **Old debts:** the legacy ledger per person with the actual numbers; the members table has a **separate "Old debts" column** (never added to the balance); settle by recording a payment on the `legacy` ledger, or a write-off (national only).
- **Settings** (sysadmin, `system.manage`): rates (new row with an effective date), start month, ahead days, reminder offsets, `reminders_from`. Other readers see the current values read only.
- Chapter Treasurers and Chairmen: the same pages limited to their chapter; Chairmen read only (they hold `payment.read.chapter` only). The Executive Officer (EO, code `exec_director`), the National Representative and the National Secretary (the admins) read all and record nothing.
- CSV exports use `toCsv` (formula-safe), at most 5000 rows, written after the repository confirms the audit row; the dialog warns that the file holds names and balances.

**Per persona:** `chapter_treasurer` (own chapter, records), `chapter_chairman` (own chapter, read only), national Treasurer through custom grants (`payment.read.all`, `payment.record` national: everything but settings), `exec_director` (read all), `sysadmin` (everything), `active_member` and `parent` (route refused).

**Acceptance criteria:** a chapter Treasurer never sees another chapter's name, balance or count; "Record payment" is absent for a Chairman and for the Executive Officer (EO), "Void" and "Adjust" absent for a chapter Treasurer; the totals equal the repository; the old-debts totals never appear in the overview figures; exporting a CSV writes one audit entry and neutralises cells that begin with `=`, `+`, `-`, `@`; tables become cards at 390 px.

**Unit tests:** page tests per tab and persona, the record dialog (reference parsing, duplicate, scope), void and adjust visibility, export, settings read only versus edit, axe in both languages. **E2E `dues-treasury.spec.ts`:** a Treasurer records a transfer from a pasted reference and the payer's balance drops; the national Treasurer exports balances; a Chairman sees no Record button; no console errors.

---

### M2f.5 `payments-edge`: Stripe behind a provider interface (stage 2)

**Files owned:** `supabase/functions/_shared/providers/payments.ts` (interface, `disabled` and `sink` implementations), `_shared/providers/stripe.ts`, `supabase/functions/payment-checkout/`, `payment-webhook/`, one **named hunk** in `supabase/functions/scheduled/` (the job `dues-daily`) and in `supabase/ops` (its schedule row), one hunk in `health` (`providers.payments`), `supabase/contracts/functions.ts` (rows for the two functions; M2f.0 verified the file is open to this append), tests.

**Interface:** `PaymentProvider { name: 'disabled'|'sink'|'stripe'; enabled: boolean; createCheckout({sessionId, amountCents, currency:'EUR', reference, successUrl, cancelUrl, customerRef}): Promise<{url, providerSessionId}>; verifyWebhook(rawBody, headers, now): Promise<ProviderEvent> }`. The `disabled` provider has `enabled=false`; `createCheckout` throws `providerDisabled`. The `sink` provider (development and tests, never in production) returns a local URL and accepts a webhook signed with a test secret. The Stripe adapter calls Stripe's hosted Checkout (`mode=payment`, `currency=eur`, `client_reference_id=sessionId`, `metadata.sessionId`, one line item whose amount is the SQL amount) with `fetch`, no SDK needed unless M4b's core already uses one.

**Functions:**
- `payment-checkout` (user JWT): body `{personId, ledger}`; calls `dues_checkout_prepare` **with the caller's JWT** (authorisation and amount come from SQL), then `createCheckout`, then `service_dues_session_attach`; answers `{url}` or the error envelope (`providerDisabled`, `nothingToPay`, `forbidden`). Rate limit through M4b's counters.
- `payment-webhook` (no JWT; signature): reads the raw body; verifies `Stripe-Signature` (HMAC-SHA256 over `t.payload`, constant-time compare, tolerance 5 minutes, secret `STRIPE_WEBHOOK_SECRET`); maps `checkout.session.completed` (when `payment_status = paid`), `checkout.session.async_payment_succeeded`, `checkout.session.expired` and `charge.refunded` into `service_dues_provider_event`; answers 200 for a duplicate or an ignored event, 400 for a bad signature, 5xx only for a transient database error so Stripe retries. Logs carry the event id and outcome, never a body.
- `dues-daily`: the `scheduled` function's new job calls `service_dues_run_daily()` once a day (05:00 UTC), with the same key checks as M4b's jobs, returns `{job, ok, summary: counts}`; the schedule row follows M4b.7's mechanism (M2f.0 V-c).
- `health` reports `providers.payments: 'disabled'|'sink'|'stripe'`. **A disabled payments provider is not a failure in production** (unlike email): the Stripe account comes later.

**Secrets:** `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `PAYMENTS_PROVIDER` (`disabled` default, `sink`, `stripe`); never in `VITE_` variables. Setting the three on staging and pointing Stripe's webhook at `payment-webhook` is the owner's step (documented in M2f's PR text, not in this item).

**Acceptance criteria:** with the provider `disabled` the checkout function refuses and the webhook answers 200 and does nothing; a correctly signed sink event completes a pending session exactly once; a replay, a tampered body, an old timestamp, a wrong amount and a wrong currency do not create a payment; the function never accepts an amount from the client; `functions:ci` passes; `functions:integration` has `dues.test` covering checkout, webhook and the daily job against the real SQL.

---

### M2f.6 `legacy-loader`: old debts into opening balances (stage 2)

**Scope.** M2d owns the import script (`scripts/people-import`, M2d.3): the CSV is the source, the ledger enriches it, and each matched ledger row is stored whole in `person_restricted.ledger_import` (`LedgerImportV1`, pinned in M2d.3). M2f owns only the **old-debts step**, in one file that the script calls. **Files owned:** `scripts/people-import/legacy-dues.ts` (M2d.3 creates it as a stub with the two signatures below; M2f.6 replaces the body), `scripts/people-import/legacy-dues.test.ts`, fictional fixtures under `scripts/people-import/fixtures/legacy-dues/`. M2f never edits the rest of M2d's script; M2d.3 owns the two call sites in `index.ts`.

**How it hooks into M2d.3's script (exactly).** After the merge, in the dry run and in the apply, `index.ts` calls `deriveLegacyEntries(ledgerImports)` and writes `legacy-dues-preview.csv` to the report directory. After a successful `service_person_import` batch, and only with `--confirm-legacy-totals`, it calls `loadLegacyDues({entries, batchId, send})`, where `send` posts batches of 200 to `service_dues_import_legacy`. Nothing else in the script knows about debts.

**Derivation (`deriveLegacyEntries`, pure, integers only).** Per person from `LedgerImportV1`:
- **Opening debt:** `Стари здължения` (the earliest year block that holds a value, `oldDebtMinor`) becomes one entry `{kind: 'opening', year: null}`; a different value in a later block is reported, not used.
- **Per year 2022 to 2026:** `Дължимо` is the **due amount** of the year: one `charge` entry for that year when it is above zero; `Платено` is the **paid** amount of the year: one `payment` entry when above zero. The twelve monthly cells are not loaded; their sum is compared with `Платено` and a difference is listed in the preview (the owner reads it).
- **Legacy balance** (computed by SQL, never stored) = opening + the year charges − the year payments − later payments on the legacy ledger ± adjustments.
- **Currency:** amounts are taken in the currency of the sheet; the loader sends `currency` per entry (`BGN` for 2022 to 2025 and `EUR` for 2026 by default, owner Q17; the run config can override a year) and SQL converts at 1.95583 keeping the original (Q17).
- **The owner confirms the derived totals before applying:** `legacy-dues-preview.csv` has one row per DeM ID and year with the sum of the twelve months, `Платено`, `Дължимо`, the opening debt and the resulting balance; the owner reads the totals in chat, and only then is `--confirm-legacy-totals` given. A row with an unknown DeM ID (the `unmatched` list of M2d.3) is not loaded and is printed (ids and counts, no names).

**Contract:** `loadLegacyDues({ entries, batchId, send, dryRun })`; entries are `{demId, year|null, kind, amountMinor, currency, note}`. It never reads a file path, never logs a name, supports `dryRun` (counts only), and is idempotent (SQL key `(import_batch, demId, year, kind, amount)`).

**Acceptance criteria:** fixture tests (`LedgerImportV1` objects, fictional) for a normal person, several years, a zero-due year, an opening debt only, a leva year, a person whose months do not add up to `Платено` (listed), an unknown DeM ID (unmatched), a repeated batch (no duplicates), `dryRun` (writes nothing) and money parsed from `"8,50"`/`"8.50"` without floats; no real data in the repository (the seed lint rule and `check:no-real-data` apply to the fixtures too).

---

### M2f.7 `adapter`: Supabase dues repository and full-stack flows (stage 3)

**Files owned:** `apps/member/src/data/supabase/repositories/duesRepository.ts` (+ test), the `dues` entry in `data/supabase/index.ts` (the stub from M2f.0), `apps/member/e2e-db/dues.spec.ts`, `supabase/fixtures/dues.golden.json` reads (written in M2f.1).

**Behaviour:** `createSupabaseDuesRepository(deps)` implements every `DuesRepository` method on the RPCs of M2f.1 and the `payment-checkout` function (through M4a's `invokeFunction`), with M4a's error mapping, request ids on every audited write, and paging caps. The mock and the adapter pass the **same** contract test file.

**Acceptance criteria:** the contract test passes for both implementations; the e2e-db flows pass on the local stack: a member sees January charges after the daily job (called by hand); a Treasurer records a transfer and the payer's balance drops; a parent pays for a child through the `sink` provider (checkout, signed webhook, balance drops, replay changes nothing); a chapter Treasurer is refused another chapter's rows by RLS; an export is audited. `grep` shows no `VITE_` secret and the bundle check passes.

---

### M2f.8 `receipts`: the numbered payment receipt (stage 2)

**Route:** `/dues/receipt/:paymentId` (route id `duesReceipt`; M2f.0 (E-d) adds the route, the guard and `paths.duesReceipt`). **Files owned:** `features/receipts/pages/ReceiptPage.tsx` (+ test), `features/receipts/components/ReceiptSheet.tsx` (+ test), `i18n/fragments/receipts.{en,bg}.json` (key `receipts`), `e2e/receipt.spec.ts`. The data comes from `useReceipt(paymentId)` (M2f.2); the links to it are M2f.3's and M2f.4's.

**Behaviour.** A printable A4 page in **Bulgarian and English together** (Bulgarian first, English below, each block `lang`-marked): "Разписка за плащане / Payment receipt" with its **number** `DM-R-<YYYY>-<NNNNNN>`, the issue date, the Foundation (name, ЕИК, address from `config/foundation.ts` and i18n), the payer (display name and DeM ID), the amount in euro (`Intl`, both locales), the date received, the method (bank transfer, cash, card), the bank reference, the **purpose** (membership dues, or old debts) and the **period** covered, a `cancelled` banner when the payment was voided, and the sentence that it is a receipt of the Foundation and **not a VAT invoice** (Q21). Every field that Закон за счетоводството чл. 7 requires and the owner listed (issuer with ЕИК, number, date, payer, amount in EUR, purpose, period, payment method) is present; a test asserts each one. A "Print or save as PDF" button calls `window.print()` (a print stylesheet hides navigation; **no PDF library is added**; the browser makes the PDF). Access is the repository's (`dues_receipt_get`): the payer set, a Treasurer or reader in scope; anyone else sees the not-found page. Mobile first: a single column at 360 px; the print layout is A4.

**Acceptance criteria:** (1) the page shows the number, amount, date, Foundation block and both languages for a seeded payment; (2) a voided payment shows the cancelled banner and keeps its number; (3) a parent opens a child's receipt, a member of another family gets not-found; (4) a chapter Treasurer opens a receipt of the own chapter only; (5) print preview contains no navigation (e2e checks the `@media print` rule through `page.emulateMedia({media:'print'})`); (6) axe clean; no horizontal scroll at 320 px; no console errors.

---

## Shared files and how conflicts are avoided

| File | Editors | Rule |
|---|---|---|
| `check-migrations.sh`, `M3.md` numbering row, `permissions.ts`, `AUDIT_ACTIONS`, `ENTITY_TYPES`, routes, nav, `routeAccess.ts`, registry and repository index, `data/supabase/index.ts` stub, `.env.example`, `SCHEMA_VERSION`, generated authz files | M2f.0 only | A builder who needs a change stops and reports |
| `domain/types/dues.ts`, schemas, rules, `config/foundation.ts`, repository interface, mock, hooks, `fragments/dues` | M2f.2 | Stage 1; stage 2 items import only |
| `features/dues/`, `fragments/duesPage` | M2f.3 | |
| `features/treasury/`, `fragments/treasury` | M2f.4 | |
| `supabase/functions/*payments*`, `payment-*`, the `scheduled` and `health` hunks, `contracts/functions.ts` rows | M2f.5 | The hunks are named and minimal; M4b's owners are not touched otherwise |
| `scripts/people-import/legacy-dues.ts`, its test and `fixtures/legacy-dues/` | M2f.6 | M2d.3 creates the stub and owns the two call sites; M2f.6 owns only these files |
| `features/receipts/`, `fragments/receipts` | M2f.8 | |
| `data/supabase/repositories/duesRepository.ts`, `e2e-db/dues.spec.ts` | M2f.7 | |

## Decisions this milestone records (DECISIONS.md, "open to correction by the product owner")

1. **Dues move into Phase 1** (owner, 2026-12-22): tracking, payer page, transfer recording, receipts, Stripe wiring, oversight, old debts. Event payments, donations, mass email, bank import and fiscal receipts stay in Phase 2.
2. **Only active members owe dues.** Seniors and advisors owe nothing in the app (owner).
3. **Dues stop from the month after the 21st birthday**, read from the date of birth, not from member type.
4. **The ledger is keyed on the M2d person record** (`person_records.id`; the member's `user_id` for a self-signup member with no record), not on an account only, because actives and old debtors may never have signed in.
5. **Two ledgers (current, legacy), append-only, never summed.** Corrections are reversals.
6. **Oldest-first allocation** computed in a view; overpayment is a credit.
7. **Due date is the first day of the period; reminders at −7, +3, +17, +31 days**; sent to the payer set; none before `reminders_from`.
8. **Plan changes apply from the first uncharged month, with monthly bridge months** to the next boundary.
9. **Rates are configuration**, edited by the sysadmin, versioned, stored on each charge.
10. **Bank reference** `DM-<DeM ID>-<YYYY-MM>`; first month of a quarter or year; old debts `DM-<DeM ID>-OLD`. IBAN and bank details are configuration and i18n.
11. **Stripe is behind a provider interface and disabled until configured**; hosted Checkout; amount computed in SQL; webhook idempotent on the event id.
12. **Void, adjust and write-off are national-only**; chapter Treasurers record payments for their chapter.
13. **Reminders reuse the `account` notification category** (no change to the foundation's seven categories).
14. **Dues routes live at `/dues` and `/treasury`**, outside `/admin`, so the admin tab pins do not change.
15. **Ledger rows are retained 10 years and pseudonymised, never deleted.**
16. **A numbered receipt for every payment** (owner): `dues_receipts`, `DM-R-<YYYY>-<NNNNNN>`, bilingual printable page meeting Закон за счетоводството чл. 7 and not a VAT invoice; a void cancels it and the number is never reused.
17. **Overpaying and paying ahead are allowed**; the excess is credit; card payment may add up to 12 months ahead.
18. **Old debts are shown with their actual numbers** in a separate field and view and never added to the new balance; they are derived from the ledger as M2f.6 says and confirmed by the owner before applying.
19. **Bank transfers are recorded** by the sysadmin, the National Treasurer and a chapter Treasurer for the own chapter. **Suspended members get no new charges.** **Everyone has one chapter.**
20. **Admins** (the Executive Officer (EO), the National Representative and the National Secretary) read the oversight page; the National Secretary gains `payment.read.all` for that.

**Earlier decisions this milestone reverses** (the DECISIONS entry above records each):

| Earlier text | Where | Change |
|---|---|---|
| "Pay own dues lists parents only … active members, seniors and advisors also pay their own dues" | DECISIONS.md line 60 (2026-10-13, "Reading the permission matrix") | Only **active** members owe dues. Seniors and advisors owe none in the app; they keep `payment.pay` only to see and settle their **old** debts |
| "Annual dues invoicing for active members and advisors" | BRIEF.md line 88 | Cadence is monthly, quarterly or yearly; active members only; advisors pay through eScribe. BRIEF.md is imported and is **not edited**; DECISIONS records the change |
| Dues invoicing, treasurer reporting and parent accounts in Phase 2 ("Money and events"); gate "one full dues cycle invoiced and reconciled by the Treasurer" | ROADMAP.md lines 89 and 93; ROADMAP §5 M7–M10 | Dues tracking, payment, oversight and old debts move into **Phase 1**; event payments, donations and mass email stay in Phase 2. ROADMAP.md is edited only through the orchestrator; PROGRESS.md's M7–M10 row is noted for the orchestrator, not edited here |
| "Annual dues amounts, and whether advisors pay": owed by the product owner with the Treasurer | ROADMAP.md line 134 and BRIEF.md line 141 | Answered: monthly 8 EUR placeholder (24 and 96), no discount, to be confirmed; advisors do not pay in the app |
| "Pay own dues" row: parent column only | ROLES-AND-PERMISSIONS.md lines 71–74 | Row unchanged in the matrix; the member-type grants of `payment.pay` stay as coded; `plannedPhase: 2` is dropped on the four `payment.*` permissions |

No other repository decision is reversed. M2d's and M2e's reversals are theirs (M2f does not depend on M2e). The combined DECISIONS entry "2026-12-22: Owner decisions for launch (M2d–M2g)" lists these reversals; M2f.0 appends only the design decisions above.

## Open questions for the product owner (each has a default; the spec is built on the default)

Closed by the owner's answers of 2026-12-22 and built as decisions: Q3 (old debts: `Стари здължения` is the opening debt and `Дължимо` per year is the due amount, M2f.6; **the owner confirms the derived totals before applying**); Q4 (overpayment is credit, paying ahead is allowed); Q6 (who records transfers: the sysadmin, the National Treasurer, a chapter Treasurer for the own chapter; the Executive Officer (EO), the National Representative and the National Secretary read only); Q8 (suspended members get no new charges); Q11 (seniors and advisors keep `payment.pay` for old debts only; seniors owe nothing new); Q15 (everyone has one chapter); Q17 (receipts are required, M2f.8); due on the 1st (Q1, the due date).

| # | Question | Default |
|---|---|---|
| Q1 | **Answered (owner, 2026-12-22):** default. When are reminders sent? | 7 days before the due date, then 3, 17 and 31 days after; then only the dashboard |
| Q2 | **Answered (owner, 2026-12-22):** the default; launch may come sooner than February. Dues start in January but launch is February 2027. What about January? | January and later charges accrue from `start_month`; the sysadmin sets `reminders_from` at launch; nothing is overdue and no reminder goes out before that date |
| Q5 | A member ages out after paying a yearly charge | **Answered (owner, 2026-12-22):** **paying ahead stops at the month of the 21st birthday, which is still owed.** The payer page and Stripe checkout never offer months after it (`dues_checkout_prepare` caps `p_ahead_months` there); a transfer above it is recorded and flagged "over the limit" for a refund by the National Treasurer |
| Q7 | May a chapter Treasurer void or adjust? | **Answered (owner, 2026-12-22):** no. National Treasurer and sysadmins only |
| Q9 | Parent's access after the child turns 18 | **Answered (owner, 2026-12-22):** **the parent stays the payer** after 18, while the M2d link exists, and gets the reminders together with the member; the member can also pay |
| Q10 | A new notification category for money? | No: reuse `account` |
| Q12 | **Answered (owner, 2026-12-22):** default. Bank-statement import and automatic matching | Phase 2. The Treasurer records each transfer by hand; the reference only pre-fills the form |
| Q13 | Stripe fees and payouts | Not tracked; each Stripe payment shows its provider reference |
| Q14 | Reference for old debts | **Answered (owner, 2026-12-22):** `DM-<DeM ID>-OLD`, and `/dues/old` says plainly that these are the periods **before 2027**, kept separately from the new dues |
| Q16 | **Answered (owner, 2026-12-22):** every member should have a DeM ID; 8 did not on 2026-12-22 and the owner is getting them from DI. A person without a DeM ID (M2d creates the ledger members who are not in eScribe without one) | Not charged until the ID is set, then charged from `start_month`; listed as an exception |
| Q17 | Are the old debts of 2022 to 2025 in leva or euro? (Bulgaria adopted the euro on 1 January 2026.) | **Answered (owner, 2026-12-22):** **everything before 1 January 2026 is in leva.** The run config's default is now BGN for 2022 to 2025 and EUR for 2026; BGN years are converted at 1.95583 and the original amount is kept and shown |
| Q18 | **Answered (owner, 2026-12-22):** default, **with a reminder to the sysadmins** (below). For counsel: 10-year accounting retention against GDPR erasure | Ledger rows and receipts stay under the legal obligation and are pseudonymised; counsel confirms the period and the notice wording |
| Q19 | Who changes the rates? | **Answered (owner, 2026-12-22):** the sysadmins |
| Q20 | A person who becomes active mid-month | **Answered (owner, 2026-12-22):** charged for that whole month |
| Q21 | **Answered (owner, 2026-12-22):** default, **with a reminder to the sysadmins**. For the accountant: confirm that the receipt meets Закон за счетоводството чл. 7 (also whether a signature or stamp line and the amount in words are needed), and that a receipt and not a VAT invoice is right. **The Foundation is not VAT-registered (owner, 2026-12-22; EU VIES shows no VAT number).** | The receipt of M2f.8 as specified (issuer with ЕИК, number, date, payer, amount in EUR, purpose, period, payment method, gapless numbering); no VAT invoice; a fiscal receipt or invoice stays in Phase 2 and needs the accountant's answer |

**Reminder for Q18 and Q21 (owner, 2026-12-22).** Until a sysadmin records counsel's answer to Q18 and the accountant's answer to Q21 (two flags in `app.settings`, `confirm_q18_retention` and `confirm_q21_receipt`, set from `/admin`), the `dues-daily` job sends every sysadmin one in-app notification on the 1st of each month (category `account`, key `dues.notifications.pendingConfirmation`, no free text). M2f.5 owns the job change and M2f.1 the two settings.

## Out of scope

Event and dinner payments, recurring donations and transparency reports, mass email, bank-statement import, fiscal receipts, tax invoices and VAT, payouts and Stripe fee accounting, refunds through Stripe, dunning beyond the four reminders, SMS reminders, a payments admin tab under `/admin`, and the contact-abroad section. Going live with the Stripe account is an owner step.

## Done after the workflow (orchestrator checklist)

1. Integrated branch: `npm run typecheck && npm run lint && npm run format:check && npm test`, the full `CI= npm run test:e2e`, the DB block on slot 8, and the full-stack e2e once; `scripts/db-slot.sh down-all`.
2. `scripts/check-migrations.sh --band 95 --lint`; `npm run db:gen:check` clean.
3. DECISIONS.md: one entry "M2f: dues" with the design decisions above (the reversals and owner answers are in the combined entry "2026-12-22: Owner decisions for launch (M2d–M2g)"); PROGRESS.md (on its own branch): M2f row, the M7–M10 row note, the Stripe account step still owed.
4. README screen table: `/dues` and `/treasury`.
5. PR text lists the checks, the open questions, the owner steps (Stripe account and keys; `reminders_from` at launch; confirm the 8 EUR placeholder) and the DECISIONS entry to read.
