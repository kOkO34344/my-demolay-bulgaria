# people-import

The sysadmin import script of M2d.3. It reads the eScribe CSV (and optionally the dues ledger) from
**local paths**, merges them, writes a report **outside the repository** and, with `--apply`, writes
the people to the production Supabase project through `service_person_import`.

It is the only path that carries real data. Real data never enters the repository: no real CSV, no
overrides file, no report is ever committed. Only `gio-atp` (as a system administrator) runs it, from
his own Mac, once the product owner has given him access to the production project. It never runs in
CI against real data. It logs counts, header names and file paths only: never a name, an email, a
phone, a birth date or a cell value.

It creates no account, assigns no role and sends no email. Opening accounts is the waves' job (M2d.7).

## Requirements

Node 22.18 or newer (Node 24 is installed on the sysadmin's Mac) runs the TypeScript files directly,
with no extra dependency:

The commands below are the whole interface; there is no `--help`.

## Run order

1. **Export** the eScribe member list to CSV, and (optional) the sheet `DM26` of
   `DeM Bulgaria Members.xlsx` to **UTF-8 CSV**. Keep both outside the repository, for example in
   `~/Documents/demolay-import/` (the repository also git-ignores `private-data/`).
2. **Dry run** (contacts no database):

   ```
   node scripts/people-import/index.ts \
     --csv ~/Documents/demolay-import/escribe.csv \
     --ledger ~/Documents/demolay-import/ledger-dm26.csv \
     --overrides ~/Documents/demolay-import/overrides.json \
     --report-dir ~/Documents/demolay-import/report
   ```

   `--report-dir` must be outside the repository work tree; the script refuses a path inside it.
3. **Read the report** and fix what it shows (see below). Fill the overrides file after confirming
   each case with the owner. Repeat the dry run until the counts are right.
4. **Apply** (writes to production):

   ```
   export SUPABASE_URL=https://<project-ref>.supabase.co
   export SUPABASE_SERVICE_ROLE_KEY=<service role key>     # from your shell, never from a file here
   node scripts/people-import/index.ts \
     --csv ... --ledger ... --overrides ... --report-dir ... \
     --apply --actor-email <your own email> --confirm-production
   ```

   The script asks you to type the project reference (the first label of `SUPABASE_URL`). It writes
   in batches of 50 and is safe to run twice: an equal source hash changes nothing.
5. **Old debts.** `--apply` with a ledger and without `--confirm-legacy-totals` imports the people and
   skips the old debts, and says so. Check `legacy-dues-preview.csv`, then run again with
   `--confirm-legacy-totals`. Until M2f.6 replaces `legacy-dues.ts`, that step sends nothing.

## What is read and where it lands

- `columns.json` carries the exact 73 eScribe headers and the target of each (`core.*` is
  `person_records`, `restricted.*` is `person_restricted`, `extra` is `extra_columns`). Headers are
  matched ignoring case, spaces, underscores and hyphens. **Every header without a mapped field is
  kept, whole, in `extra_columns`.** A header mapped twice, or a missing `DeMolay ID` or `Last Name`,
  aborts the run before any write. A header count other than 73 is a warning.
- The chapter code is `Listed Org No` when it is a known code, otherwise the `#NNNNNN` code in
  `Primary Chapter` (`chapter-codes.json`). A row with neither, or a code that does not resolve,
  aborts the run. Everyone has exactly one chapter; `Dual Chapter` stays text.
- The ledger is read by position, in the layout of the real export of the sheet `DM26` (87 columns):
  - **Row 1** holds the labels. Only `Плащания през <year>` is used: each label starts a block of
    14 payment columns (`01` to `12`, `Платено`, `Дължимо`). The other labels (organisation, date,
    note) are ignored.
  - **Row 2** holds the headers. The 17 identity headers stand **once**, in columns 0 to 16, before
    the first year label: `Дьо Моле №`, `Обител`, `Активен член`, `Дата на раждане`, `Години`,
    `Телефон`, `Имейл`, `Молба от`, `Приет на`, `Длъжност`, `Родител / Гарант`, `Ложа`, `Ориент`,
    `Телефон2`, `е-mails`, `Стари здължения`, `Прием (плащ и знак)` (the last one may hold a line
    break and trailing spaces). The payment headers are written under the first year only; under a
    later year a header cell may be empty and then means "the same as the first block". A filled
    header that differs, a missing identity header or a block that overlaps the next aborts the run,
    printing header names only.
  - **Data** starts at row 3. A year block whose payment cells are all empty is valid and gives no
    amounts, so the later years can stay empty until someone fills them. The identity values are read
    once; the admission payment (`Прием`) belongs to the first year.
  - **Row numbers** (`ledger-row-<n>`, the report) are the rows of the spreadsheet, not the physical
    lines of the file, so a line break inside a header cell does not shift them.
  - **`Активен член` is the person's full name**, not an active flag. `columns.json` names it as
    `ledgerNameColumn`; it is never read as a status, and no status, member type or wave comes from
    it. It is kept in `ledger_import` as `fields.name`.

  The ledger is matched **only by DeM ID** (`Дьо Моле №`). The CSV wins; the ledger fills
  empty contacts, birth date and sponsor lodge and town; differences are listed as discrepancies.
  The ledger's `Длъжност` (office) is stale and never feeds positions, a role or the suggested wave.
- A ledger row without a DeM ID is merged only through the overrides `match` map, and a ledger member
  who is not in eScribe becomes a person with no DeM ID only through `create` (`import_key`
  `ledger-row-<n>`). A name for such a person comes from the ledger name column (`Активен член`, set as
  `ledgerNameColumn` in `columns.json`), or from `set` in the overrides. If the town in `Обител`
  does not resolve to a chapter, the person is imported with no chapter and the flag `needs_chapter`
  (they pick a chapter at the first sign-in; `set.ledger-row-<n>.chapter_code` settles it earlier).
  A DeM ID is never guessed or generated.
- **Questions asked at the first sign-in.** A birth date that differs between eScribe and the ledger keeps
  the eScribe date and sets `needs_birth_date_confirm` (`set.<id>.birth_date` settles it). The report
  summary counts both flags. A chapter of kind `at_large` holds advisors only: a person who is not an
  advisor and would be at large aborts the run, naming the key (`set.<id>.chapter_code` or `member_type`).
- The script sends `core` and `restricted` to `service_person_import` with camelCase keys (`rpcPayload.ts`).

## Amounts and phones

- **Amounts** (old debts, admission, months, paid, due) are read to integer minor units. A value
  with one separator and four or more decimals (the float noise of an xlsx export, such as
  `999.9999999999999`) is accepted only when it is within 0.000001 of a whole number of cents
  (measured in cents) and is rounded to cents; any other such value is an unreadable amount. Ten or
  more decimals is a computed value, such as leva converted to euro by a formula
  (`30 / 1.95583 = 15.338756435886555`), and is rounded half up to cents (15.34). Exactly
  three decimals stay a thousands group (`1.200` is 1200).
- **Every CSV cell** loses one leading apostrophe (the Excel text marker) before it is stored.
- **Phones** (`Preferred Phone`, the ledger `Телефон` and `Телефон2`, and every unmapped header that
  names a phone, such as `Alternate Phone` and the parent phones) are written in one form: spaces,
  dashes, dots, brackets and slashes are removed; `+359…`, `00359…`, `0XXXXXXXXX`, `359XXXXXXXXX` and
  a 9-digit number starting with 8 or 9 become `+359XXXXXXXXX` (a `0` right after `+359` is dropped);
  another country's `+` (or `00`) number becomes `+<digits>`. Anything else stays as cleaned text and
  is an **unclear phone**: listed by key and header in `unclear-phones.csv`, counted in
  `summary.json` (`unclearPhones`), never printed with its value. Phones are compared in this form.

## The overrides file

Local, git-ignored (name it `*.local.json` if it lives in the repository tree; keep it outside it
otherwise), never committed. The ids below are **fictional**:

```json
{
  "exclude": ["990999"],
  "set": {
    "990001": { "chapter_code": "066033", "member_type": "senior", "wave": 1, "birth_date": "2005-01-31" }
  },
  "match": { "ledger-row-12": "990002" },
  "create": ["ledger-row-14"]
}
```

`exclude` drops a CSV person from the run; `set` overrides mapped fields after the merge (the key is a
DeM ID or a `ledger-row-<n>` import key); `match` forces a ledger row onto a DeM ID; `create` makes a
person without a DeM ID from a ledger row the owner confirmed as a member not in eScribe. A key that
starts with `_` (for example `"_note"`) is a comment and is ignored; any other unknown key aborts.

## The report

Written with mode `0600` to `--report-dir`. The files hold personal data and are for the owner only.

| File                                                    | Content                                                                    |
| ------------------------------------------------------- | -------------------------------------------------------------------------- |
| `summary.json`                                          | counts, unreadable cells by line and column, excluded ids                  |
| `discrepancies.csv`                                     | DeM ID, field, CSV value, ledger value                                     |
| `unmatched-ledger.csv`, `ambiguous-ledger.csv`          | ledger rows whose DeM ID is unknown or appears twice (never merged)        |
| `ledger-no-id.csv`, `awaiting-dem-id.csv`               | ledger rows without a DeM ID, and the people created without one           |
| `ledger-suggestions.csv`                                | candidate DeM IDs by exact transliteration of the ledger name (only with `ledgerNameColumn`)  |
| `unclear-phones.csv`                                    | source, key and header of each phone that fits no known shape              |
| `unmapped-headers.txt`, `statuses.txt`                  | headers kept in `extra_columns`; the distinct `DeMolay Status` texts       |
| `no-birth-date.csv`, `no-email.csv`, `minors.csv`       | the people the waves need to handle                                        |
| `legacy-dues-preview.csv`                               | per DeM ID and year: sum of months, paid, due, opening debt, to be confirmed |

## Tests

`npm test` runs the tests beside each file (Vitest, on fictional fixtures only: DeM IDs 990001 to
990999, emails at `example.test`, phones `+359 000 000 xxx`). `npm run check:no-real-data` fails when
a fixture holds anything else. To refresh the golden report files after an intended change:
`UPDATE_GOLDEN=1 npx vitest run --root apps/member scripts/people-import/report`.
