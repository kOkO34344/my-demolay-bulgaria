/**
 * The old-debts step of the import script (M2f.6). M2d.3 shipped this file as a stub; M2f.0 widened
 * its types and the two call sites in `index.ts`; M2f.6 owns the bodies, the test and
 * `fixtures/legacy-dues/`.
 *
 * Derivation (pure, integers only), per person from the matched `LedgerImportV1`:
 * - `Стари здължения` (`oldDebtMinor`) is one `opening` entry with no year;
 * - for each year block 2022 to 2026, `Дължимо` above zero is one `charge` entry and `Платено`
 *   above zero one `payment` entry; the twelve monthly cells are not loaded, only compared with
 *   `Платено` (see `legacyDuesIssues`).
 * Amounts stay in the sheet's currency: leva for 2022 to 2025 and for the opening debt, euro for
 * 2026 (owner, Q17); SQL converts leva at 1.95583 and keeps the original. The balance is computed
 * by SQL and never stored.
 *
 * The loader never reads a file, never logs a name (a DeM ID or `ledger-row-<n>` and sums only),
 * sends at most 200 rows per call and gives each call its own request id derived from the content
 * of the load, so running the same import again (with a new run id, as the script does) changes
 * nothing. A corrected ledger is a different load: applying it over an earlier one adds rows.
 */
import { createHash } from 'node:crypto';

import type { LedgerImportV1 } from './types.ts';

/** One ledger line for `service_dues_import_legacy` (amounts in the ledger's own currency). */
export interface LegacyDuesEntry {
  /** The DeM ID or, for a person without one, the import key (`ledger-row-<n>`), as `report.ts` prints it. */
  personKey: string;
  /** 2022 to 2026, or null for the opening debt. */
  year: number | null;
  kind: 'opening' | 'charge' | 'payment';
  /** Minor units (stotinki or cents) of `currency`. */
  amountMinor: number;
  currency: 'BGN' | 'EUR';
  note: string;
}

/** A matched ledger row with the key of the person it belongs to. */
export interface LegacyDuesPerson {
  personKey: string;
  ledger: LedgerImportV1;
}

export type RpcSend = (fn: string, args: Record<string, unknown>) => Promise<unknown>;

export type LegacyCurrency = LegacyDuesEntry['currency'];

/** The years the database accepts for a `charge` or a `payment`. */
export const LEGACY_FIRST_YEAR = 2022;
export const LEGACY_LAST_YEAR = 2026;
/** Rows per `service_dues_import_legacy` call (the database refuses more). */
export const LEGACY_BATCH_SIZE = 200;
export const LEGACY_NOTE_MAX = 200;
/** The fixed conversion rate of the lev, 1.95583, as an integer ratio (the same as SQL). */
const BGN_PER_EUR_NUMERATOR = 195583n;
const BGN_PER_EUR_DENOMINATOR = 100000n;

/** Everything before 1 January 2026 is in leva (owner, Q17); the run config can override a year. */
export const DEFAULT_CURRENCY_BY_YEAR: Readonly<Record<number, LegacyCurrency>> = {
  2022: 'BGN',
  2023: 'BGN',
  2024: 'BGN',
  2025: 'BGN',
  2026: 'EUR',
};

export interface LegacyDuesOptions {
  /** Overrides of the currency of a year block. */
  currencyByYear?: Partial<Record<number, LegacyCurrency>>;
  /** The currency of `Стари здължения` (debts from before 2022): leva by default. */
  openingCurrency?: LegacyCurrency;
}

/** A value the derivation did not load or that the owner should look at; keys and sums only. */
export interface LegacyDuesIssue {
  personKey: string;
  year: number | null;
  problem:
    'months_differ_from_paid' | 'negative_amount' | 'year_out_of_range' | 'not_an_integer_amount';
  /** For `months_differ_from_paid`: the sum of the twelve monthly cells and `Платено`. */
  monthsMinor?: number;
  paidMinor?: number;
}

const KIND_ORDER: Record<LegacyDuesEntry['kind'], number> = { opening: 0, charge: 1, payment: 2 };

/** Person key, then opening before charges before payments, then year: the same order every run. */
export function compareEntries(a: LegacyDuesEntry, b: LegacyDuesEntry): number {
  if (a.personKey !== b.personKey) return a.personKey < b.personKey ? -1 : 1;
  if (a.kind !== b.kind) return KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
  if ((a.year ?? 0) !== (b.year ?? 0)) return (a.year ?? 0) - (b.year ?? 0);
  return a.amountMinor - b.amountMinor;
}

function currencyOf(year: number, options: LegacyDuesOptions): LegacyCurrency {
  return options.currencyByYear?.[year] ?? DEFAULT_CURRENCY_BY_YEAR[year] ?? 'EUR';
}

/** Where the line comes from: the sheet and its row, never a cell value. */
function noteOf(ledger: LedgerImportV1): string {
  return `${ledger.sheet} row ${ledger.row}`.slice(0, LEGACY_NOTE_MAX);
}

function analyse(
  people: LegacyDuesPerson[],
  options: LegacyDuesOptions,
): { entries: LegacyDuesEntry[]; issues: LegacyDuesIssue[] } {
  const entries: LegacyDuesEntry[] = [];
  const issues: LegacyDuesIssue[] = [];

  for (const { personKey, ledger } of people) {
    const note = noteOf(ledger);
    /** An entry for a positive integer amount; zero or empty is no entry, anything else an issue. */
    const add = (
      kind: LegacyDuesEntry['kind'],
      year: number | null,
      amount: number | null,
      currency: LegacyCurrency,
    ) => {
      if (amount === null || amount === 0) return;
      if (!Number.isSafeInteger(amount)) {
        issues.push({ personKey, year, problem: 'not_an_integer_amount' });
      } else if (amount < 0) {
        issues.push({ personKey, year, problem: 'negative_amount' });
      } else {
        entries.push({ personKey, year, kind, amountMinor: amount, currency, note });
      }
    };

    add('opening', null, ledger.oldDebtMinor, options.openingCurrency ?? 'BGN');

    for (const [label, block] of Object.entries(ledger.years)) {
      const year = /^\d{4}$/.test(label) ? Number(label) : Number.NaN;
      const monthValues = Object.values(block.months);
      const anyMonth = monthValues.some((m) => m !== null);
      if (!(year >= LEGACY_FIRST_YEAR && year <= LEGACY_LAST_YEAR)) {
        if (anyMonth || block.dueMinor !== null || block.paidMinor !== null) {
          issues.push({
            personKey,
            year: Number.isNaN(year) ? null : year,
            problem: 'year_out_of_range',
          });
        }
        continue;
      }
      const currency = currencyOf(year, options);
      add('charge', year, block.dueMinor, currency);
      add('payment', year, block.paidMinor, currency);

      const months = monthValues.reduce<number>((sum, m) => sum + (m ?? 0), 0);
      const paid = block.paidMinor ?? 0;
      if ((anyMonth || block.paidMinor !== null) && months !== paid) {
        issues.push({
          personKey,
          year,
          problem: 'months_differ_from_paid',
          monthsMinor: months,
          paidMinor: paid,
        });
      }
    }
  }
  entries.sort(compareEntries);
  return { entries, issues };
}

/** Derives the old-debt entries from the matched ledger rows (sorted, integers only). */
export function deriveLegacyEntries(
  people: LegacyDuesPerson[],
  options: LegacyDuesOptions = {},
): LegacyDuesEntry[] {
  return analyse(people, options).entries;
}

/**
 * What the owner reads before `--confirm-legacy-totals`: years whose months do not add up to
 * `Платено`, and negative or unreadable amounts and year blocks outside 2022 to 2026 (these last
 * three are not loaded). Keys, years and sums only.
 */
export function legacyDuesIssues(
  people: LegacyDuesPerson[],
  options: LegacyDuesOptions = {},
): LegacyDuesIssue[] {
  return analyse(people, options).issues;
}

/** Euro cents of an amount, as SQL computes them: leva at 1.95583, rounded half up, never a float. */
export function toEuroCents(amountMinor: number, currency: LegacyCurrency): number {
  if (currency === 'EUR') return amountMinor;
  const cents =
    (2n * BigInt(amountMinor) * BGN_PER_EUR_DENOMINATOR + BGN_PER_EUR_NUMERATOR) /
    (2n * BGN_PER_EUR_NUMERATOR);
  return Number(cents > 0n ? cents : 1n);
}

/** A row the database accepts (it refuses the whole call for one bad row). */
function sendable(entry: LegacyDuesEntry): boolean {
  const yearOk =
    entry.kind === 'opening'
      ? entry.year === null
      : entry.year !== null &&
        Number.isInteger(entry.year) &&
        entry.year >= LEGACY_FIRST_YEAR &&
        entry.year <= LEGACY_LAST_YEAR;
  return (
    yearOk &&
    entry.personKey.trim() !== '' &&
    Number.isSafeInteger(entry.amountMinor) &&
    entry.amountMinor > 0 &&
    entry.amountMinor < 1e12 &&
    (entry.currency === 'BGN' || entry.currency === 'EUR') &&
    entry.note.length <= LEGACY_NOTE_MAX
  );
}

/**
 * A key of the whole load: the hash of the sendable entries in their stable order. The script
 * passes a new run id every time, so the run id cannot make a repeated import idempotent; the
 * content can.
 */
export function legacyLoadKey(entries: LegacyDuesEntry[]): string {
  const rows = entries
    .filter(sendable)
    .sort(compareEntries)
    .map((e) => [e.personKey, e.year, e.kind, e.amountMinor, e.currency, e.note]);
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}

/**
 * The request id of one call: a UUID derived from the load key and the call's position. Each call
 * is its own `import_batch` in SQL (one id for every call would make the second a replay of the
 * first), and the same load sent again gets the same ids, which SQL recognises.
 */
export function chunkRequestId(loadKey: string, index: number): string {
  const hex = createHash('sha256').update(`dues-legacy:${loadKey}:${index}`).digest('hex');
  const variant = ((parseInt(hex.charAt(16), 16) & 0x3) | 0x8).toString(16);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `5${hex.slice(13, 16)}`,
    `${variant}${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-');
}

/** What the dry run prints: per year and per person, keys and sums only, never a name. */
export interface LegacyDuesSummary {
  people: number;
  entries: number;
  /** By year (`opening` for the opening debt), in the sheet's minor units and currency. */
  years: {
    year: number | 'opening';
    currency: LegacyCurrency;
    dueMinor: number;
    paidMinor: number;
  }[];
  /** Euro cents, converted as SQL does; positive is owed, negative is credit. */
  balances: { personKey: string; balanceCents: number }[];
}

export function summarizeLegacyDues(entries: LegacyDuesEntry[]): LegacyDuesSummary {
  const ok = entries.filter(sendable);
  const years = new Map<string, LegacyDuesSummary['years'][number]>();
  const balances = new Map<string, number>();
  for (const e of ok) {
    const year = e.year ?? 'opening';
    const key = `${year}:${e.currency}`;
    const row = years.get(key) ?? { year, currency: e.currency, dueMinor: 0, paidMinor: 0 };
    if (e.kind === 'payment') row.paidMinor += e.amountMinor;
    else row.dueMinor += e.amountMinor;
    years.set(key, row);
    const cents = toEuroCents(e.amountMinor, e.currency);
    balances.set(
      e.personKey,
      (balances.get(e.personKey) ?? 0) + (e.kind === 'payment' ? -cents : cents),
    );
  }
  const order = (y: number | 'opening') => (y === 'opening' ? 0 : y);
  return {
    people: balances.size,
    entries: ok.length,
    years: [...years.values()].sort(
      (a, b) => order(a.year) - order(b.year) || a.currency.localeCompare(b.currency),
    ),
    balances: [...balances.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([personKey, balanceCents]) => ({ personKey, balanceCents })),
  };
}

function count(answer: unknown, key: string): number {
  const value =
    typeof answer === 'object' && answer !== null
      ? (answer as Record<string, unknown>)[key]
      : undefined;
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

export interface LoadLegacyDuesResult {
  /** Rows sent to the database (0 in a dry run). */
  sent: number;
  /** Rows whose person key matched nobody (SQL keeps them in `dues_legacy_unmatched`). */
  unmatched: number;
  loaded: number;
  /** Rows the database already held from the same call. */
  duplicates: number;
  /** Rows not sent because the database would refuse them. */
  skipped: number;
}

/** Sends the entries to `service_dues_import_legacy`, keyed by `personKey`, at most 200 per call. */
export async function loadLegacyDues(args: {
  entries: LegacyDuesEntry[];
  /** The script's run id: printed with the counts; the database ids come from the content. */
  batchId: string;
  /** The administrator the audit rows are written for (`p_actor`). */
  actor: string;
  send: RpcSend;
  /** Counts only; writes nothing. */
  dryRun?: boolean;
  /** Where the counts and sums go (never a name); the console by default. */
  log?: (line: string) => void;
}): Promise<LoadLegacyDuesResult> {
  const log = args.log ?? ((line: string) => console.log(line));
  const ok = args.entries.filter(sendable).sort(compareEntries);
  const skipped = args.entries.length - ok.length;
  const result: LoadLegacyDuesResult = {
    sent: 0,
    unmatched: 0,
    loaded: 0,
    duplicates: 0,
    skipped,
  };

  if (args.dryRun) {
    const summary = summarizeLegacyDues(ok);
    log(
      `Old debts (dry run, nothing written): ${summary.entries} entries for ${summary.people} people, ` +
        `${skipped} not loadable.`,
    );
    for (const y of summary.years) {
      log(`  ${y.year} (${y.currency}, minor units): due ${y.dueMinor}, paid ${y.paidMinor}`);
    }
    for (const b of summary.balances) log(`  ${b.personKey}: balance ${b.balanceCents} euro cents`);
    return result;
  }

  const loadKey = legacyLoadKey(ok);
  for (let i = 0; i < ok.length; i += LEGACY_BATCH_SIZE) {
    const chunk = ok.slice(i, i + LEGACY_BATCH_SIZE);
    const answer = await args.send('service_dues_import_legacy', {
      p_batch: chunk.map((e) => ({
        personKey: e.personKey,
        year: e.year,
        kind: e.kind,
        amountMinor: e.amountMinor,
        currency: e.currency,
        note: e.note,
      })),
      p_actor: args.actor,
      p_request_id: chunkRequestId(loadKey, i / LEGACY_BATCH_SIZE),
    });
    result.sent += chunk.length;
    result.loaded += count(answer, 'loaded');
    result.duplicates += count(answer, 'duplicates');
    result.unmatched += count(answer, 'unmatched');
  }
  log(
    `Old debts (run ${args.batchId}): ${result.sent} entries sent (${result.loaded} loaded, ${result.duplicates} already there, ` +
      `${result.unmatched} with an unknown key), ${skipped} not loadable.`,
  );
  return result;
}
