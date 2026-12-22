# Handoff: `gio-atp`'s session of 22 December 2026

**From:** `gio-atp`, co-owner of the GitHub organisation `DeMolayBG`, working with Claude on his Mac.
**To:** koko (`kOkO34344`), the **product owner**, who approves every merge and does the Supabase and M4 work.
**Status:** decisions taken and specs written. No feature code has been built in this session.

This file holds no personal data. The member data and the ritual material stay on `gio-atp`'s Mac (see §4) and must never enter this repository.

---

## 1. Decisions taken in this session

These were made by `gio-atp` and are binding once the product owner merges #55. The full record is the DECISIONS.md entry "2026-12-22: Owner decisions for launch (M2d–M2g)". Several earlier decisions are reversed; the entry lists each one with its line.

### Admins and access
- **GitHub:** the repository is in the organisation `DeMolayBG` (moved 2026-12-22), owned by `kOkO34344` and `gio-atp`. `kOkO34344` stays the product owner and the code owner.
- **Supabase, Vercel and the app's sysadmin role:** `gio-atp` asked to be a system administrator beside koko. The product owner decides this separately. More admins come later, once people have accounts.
- Merges go through a pull request with the code owner's approval. Organisation owners can bypass that only through a pull request.

### Members and launch
- **All the organisation's member data is imported, with nothing left out.** The source is the DeMolay International eScribe export (202 people, 73 columns); the Treasurer's dues ledger enriches it. The DeMolay ID is the key.
- **Stored for every person:** email, phone, postal address and date of birth.
- **Special-category data** (the belief question, parents' Masonic status and lodge, family, employer and so on) goes in a restricted table. Only the sysadmin, the **Executive Officer (EO)** (role code `exec_director`) and the National Representative can read it, through an audited request.
- **Accounts are created at first sign-in,** from a personal link valid for 30 days. Rollout runs in waves, sent by the sysadmin:
  1. advisors and admins;
  2. Главен Съветник (Master Councilor) holders;
  3. active members and seniors.
- **First sign-in:**
  1. confirm the data on file;
  2. fill in what is missing;
  3. optionally add a photo (every account type may have one);
  4. tick **one consent box** covering the terms, privacy, data protection and photos;
  5. answer the enrichment questions (interests, field of study or work, skills to develop, preferred events, optional social media);
  6. complete the existing questionnaire.
- **Minors** enter a parent's email. The parent receives a link to a linked account, and an admin reviews both.
- **Minimum age 12.** Under-14s have their own account, and a parent gives the consents.
- **Senior at 21 is automatic.** The member receives a congratulation email that invites him to become an advisor. An officer keeps his office until his term ends.
- **Everyone has exactly one chapter.** "Chapter At Large" and "Priory At Large" people are national members. "Bulgaria (Jurisdiction)" people are national staff.
- **Chapter leaders see** the people in their chapter who have not signed up yet, so they can phone them.
- **People with no email on file** are collected by message in the members' group, and an admin adds the addresses.
- **Chapters:**

  | eScribe chapter | City |
  |---|---|
  | Sveta Sofia | София |
  | Tsarevgrad Tarnov | Велико Търново |
  | Saint Anastasia | Бургас |
  | Kapitan Petko Voyvoda Garibaldino | Пловдив |
  | Saint Archangel Michael | Варна |

### Officers and minutes (DeMolay International rules 317)
- **Offices:** all chapter offices from 317.1, **the Organist included**, plus the Chairman and the National Master Councillor. **Every term is 1 year.** An officer holds over until a successor is installed.
- **Who records which office:**
  - the MC records the offices he appoints;
  - the Chairman records the Scribe and the Treasurer;
  - the Scribe records election results from approved minutes;
  - the sysadmin records the Chairman and the National Master Councillor.
- This reverses "role assignment is sysadmin only".
- **Extra access** goes only to the MC, Chairman, Scribe, Treasurer and National Master Councillor. The other offices are titles.
- **A Treasurer may be under 18,** supervised by an advisor. This deviates from DI 317.4.
- **Titles:** "Главен Съветник" in Bulgarian. "Scribe" in English, while the Bulgarian stays "Секретар". "National Secretary" stays as it is.
- **First-login gap questions** for MCs, Chairmen and advisors about their chapter's offices and active members.
- **Minutes** follow the Протокол template:
  - the Scribe drafts; if there is no Scribe, the MC, Senior Councilor or Junior Councilor drafts;
  - the MC approves.
  - **Every member of the chapter reads the approved minutes and the ballot details,** rejected candidates included. Admins and national officers read them centrally.
- Attendance is picked from the roster in three groups: advisors and Supreme Council, active members, and visitors.
- **Three unexcused absences** in a row notify the Chairman.

### Dues
- **Who pays:** active members only. The parent pays for a minor.
- **Periods and amount:** monthly, quarterly or yearly; **8 EUR a month** is a placeholder; no discount for paying ahead.
- **Due date:** the 1st of the period. Charges start in **January 2027**, and dues stop after the month of the 21st birthday.
- **Who doesn't pay:** seniors pay nothing new, and advisors pay through eScribe. Suspended members get no new charges.
- **Payment methods:**
  - **Bank transfer** to Фондация „Дьо Моле България“, IBAN BG88 UNCR 7000 1525 2181 44, BIC UNCRBGSF, UniCredit Bulbank, with the reference `DM-<DeM ID>-<YYYY-MM>`.
  - **Stripe**, wired in but switched off until `gio-atp` provides the account.
- **Overpaying and paying ahead are allowed;** the excess becomes credit.
- **Receipts are issued** for every payment: numbered, from the Foundation, with the fields Bulgarian law requires (Закон за счетоводството чл. 7). They are not VAT invoices. Records are kept for 10 years.
- **Old debts (2022–2026)** come from the ledger and are shown with their actual figures, **separately** from the new tracking.
- **Who sees and records what:**
  - transfers are recorded by the sysadmin, the National Treasurer and a chapter Treasurer for his own chapter;
  - the National Treasurer, admins and sysadmins have an oversight page.

### Usage analytics
- Sign-ins and feature use are tracked per user, chapter and city, with the **full IP address for every user**.
- **Every figure is shown, even for small groups.**
- Dashboards are for the sysadmins and admins.
- Raw data is kept 12 months and totals indefinitely.
- The city comes from a lookup file stored in the app (DB-IP), not from a third-party service.

### Library, uploads and parents
- **Members upload** documents, images and video into events, forms and the digital library.
- **Approval:** the chapter advisor approves chapter items, and the **sysadmin** approves any item. Approvers are emailed about every pending upload.
- **Parents** upload into a parents section and get a **parents' feed** for proposals, ideas and requests. An admin approves each parent post, and then every signed-in user can read it.
- **Location data** is stripped from every image and video.
- Upload limits follow the current Supabase plan, Free for now.
- A placeholder page "Contact DeMolay abroad" is added; its content is to be decided.

### Second round of answers (22 December, afternoon)
Recorded in the specs as "Answered (owner, 2026-12-22)", where "owner" means `gio-atp`:
- **M2d:**
  - Q4: the ledger is exported to CSV.
  - Q6: the default.
  - Q9: kept, and the importer accepts the second eScribe export ("Full Data", 75 headers).
  - Q14: free text, no suggestions, 50 to 500 characters.
  - Q16: the belief answer and the sponsors stay empty for existing members and are mandatory in the future application form for new members.
- **M2e:**
  - Q6, Q9, Q10 and Q11: the defaults.
  - The Chairman also gets questions about the chapter's details (meeting day and place, contact, term length) at first sign-in.
- **M2f:**
  - The amounts are confirmed.
  - Paying ahead stops at the month of the 21st birthday, and that month is still owed.
  - The parent stays the payer after 18.
  - Old debts before 2026 are in leva.
  - Only the sysadmins change the rates.
  - The sysadmins are reminded monthly until counsel (Q18) and the accountant (Q21) confirm.
- **M2g:**
  - The "DeMolay abroad" page becomes "DeMolay around the world": a map and list of the European jurisdictions, and a contact button for the DeMolay Europe coordinator.
  - Replies on the parents' posts are wanted, and come with the comments feature of the next milestone.
  - The tour ends with an "Add to home screen" card.
- **For koko (M4a.5):** "Remember me" must work with real sign-in. When it is ticked, the session survives closing the browser. When it isn't, the session ends with the browser session. Please confirm M4a.5 does this; the checkbox exists today, but M4a does not mention it.

### Role tips at first sign-in
- Every person sees a short tour of the core features **for their member type and roles**, once, after the welcome wizard and the questionnaire. They can replay it from the profile. A person given a new role later sees only that role's tips. This is M2g.10.

### Legal
- The texts are drafted for **ФОНДАЦИЯ ДЬО МОЛЕ БЪЛГАРИЯ**, ЕИК 207264054, Sofia 1680, ж.к. Борово, ул. Невестина скала № 16:
  - a privacy notice;
  - terms of use;
  - the single account-creation consent;
  - questions for DeMolay International.
- **Counsel has given a positive first indication,** and work proceeds as planned. Counsel's changes, if any, come through `gio-atp`.
- The documents themselves are on `gio-atp`'s Mac (§4), not in the repository.

---

## 2. New milestones (specs in this pull request)

| # | Spec | Scope | DB band |
|---|---|---|---|
| **M2d** | `docs/milestones/M2d.md` | People registry (pre-loaded records and restricted data); claim links; rollout waves; first sign-in wizard; minors and parents review; minimum age 12; automatic senior with the congratulation email; the sysadmin's handoff import script (dry run by default, conflict report, nothing real committed) | 93 |
| **M2e** | `docs/milestones/M2e.md` | Offices and terms under DI 317; who records what; first-login gap questions; minutes (Протокол) and attendance; three-absence flag | 94 |
| **M2f** | `docs/milestones/M2f.md` | Dues ledger and periods; bank transfers and receipts; Stripe behind a switch; reminders; treasurer oversight; old debts kept separate | 95 |
| **M2g** | `docs/milestones/M2g.md` | Usage analytics; member and parent uploads with approval; parents' feed; stripping location from photos and videos; "DeMolay abroad" placeholder; role tips after the first sign-in | 96 |
| **M2h** | `docs/milestones/M2h.md` | Private messages (including adult to minor, with a Report button and an audited read only after a report) and chapter and national group chats with Chairman and sysadmin moderation, kept 48 months; comments on news and parents' posts; the help center FAQ; the application form for new members with ballot and initiation; the 2026–27 calendar import script | 97 |

**Build order:** M4a must merge first. Then **M2d → M2i → M2e → M2f → M2g → M2h**, one after another (M2i, launch content and open calendar, is band 98 and is built right after M2d; see `docs/milestones/M2i.md`), because their database items share DB slot 8. M4b (koko) can run in parallel with them. M2d's Supabase adapter item and M2f's Stripe functions plug into M4b once it has merged.

**Timeline:** dues accrue from 1 January 2027, while the app launches later. Until launch, members pay by bank transfer and the Treasurer keeps track. Reminders start when the sysadmin switches them on at launch.

---

## 3. What koko needs to do, in order

1. **Access** (issue #54):
   - **GitHub:** done on 2026-12-22 by the move to `DeMolayBG`. `.github/CODEOWNERS` stays as it is.
   - **Supabase and Vercel:** the product owner decides whether and when `gio-atp` gets access, at the latest before the import script runs on real data (M2d.3).
   - **Two-factor authentication** on for both people, on all three services.
2. **Push the M4a branch.** Done on 2026-12-22 (`55dfa3b`).
3. **Finish M4a:**
   - the final checks and the stack block;
   - the review of the whole diff against `origin/main` (see the "Lessons" in PROGRESS);
   - the fix round;
   - the orchestrator checklist;
   - **open the M4a pull request.** The product owner merges it.
4. **Review and merge this pull request** (the M2d–M2g specs, the DECISIONS entry and this handoff).
5. **Update the tracker on `docs/progress-tracker`.** Add:
   - rows for M2d–M2g in the milestones table;
   - the decisions above;
   - the new build order;
   - the facts that `gio-atp` runs the pipeline for M2d–M2g and that koko does M4b.
6. **M4b (edge functions, email and SMS, staging):** proceed as specced. It has new dependants:
   - M2d.9 (claim emails and the senior email in the scheduler);
   - M2f.5 (the `dues-daily` job and the Stripe webhook);
   - M2g (`usage-session`, `image-scrub`).

   Keep Supabase "Deploy to production" **off** until M4b's first apply.
7. **Do not import or request real member data.** `gio-atp` runs the real import himself at handoff, from his own machine (M2d.3). Until then, development and staging use fictional people only.
8. **Signal `gio-atp` that he can continue.** When steps 1–5 are done, close issue #54 with a comment that starts with **"HANDOFF DONE"**. It must give:
   - the state of `gio-atp`'s access on GitHub, Supabase and Vercel;
   - the merged PR numbers for M4a and the specs;
   - the state of `main` (commit) and of the tracker;
   - whether M4b is running, and anything that needs an answer from `gio-atp`.

   M4b doesn't have to be finished: `gio-atp` builds M2d to M2g on milestone branches from `main`, one pull request each, while koko works on M4b. Until that comment exists, `gio-atp` does not start building, so the two of you never edit the same thing at once.

---

## 4. Material that stays on `gio-atp`'s Mac (never in git)

`~/Developer/demolay-bg-intake/` is private: chmod 700, outside iCloud and outside git, on a FileVault-encrypted disk. Its `README.md` lists every file and `MANIFEST.sha256` holds the checksums. It contains:

- **DeMolay International and Bulgarian governance documents:** by-laws and rules, officer duties, the chapter by-law template, the education-event regulation.
- **Form templates:** Протокол, Присъствен лист, the membership application, the education-event proposal.
- **Member materials:** the handbook and the obligatory days.
- **Ritual material**, restricted: it goes into the restricted library at handoff.
- **Personal data:**
  - the eScribe export of 2026-12-22;
  - the dues ledger 2022–2026;
  - the interests survey;
  - the 2026–27 advisor list;
  - the merge files: discrepancies, resolutions, ID matches, and the no-email list.
- **The legal drafts and the Word package for counsel.**

`gio-atp`'s resolutions of the data conflicts are recorded there (`merge-resolutions.md`). The import script (M2d.3) reads these files locally.

**Note:** the private repository `joro2404/jacques-web` still tracks the ritual PDFs and the official documents. `gio-atp` reviewed its access list and is fine with it.

---

## 5. Still open (`gio-atp` to answer)

- The 8 dues amount and the period amounts are placeholders. `gio-atp` will provide the Stripe account later.
- The privacy contact email and phone, the youth-protection contact, and refund rules, all for the legal texts.
- Who in each chapter holds which office (`gio-atp` sends MCs, Chairmen and the National Master Councillor by DeMolay ID), plus the remaining questions listed in each spec's "Open questions" section, which have defaults.
