import { detectDelimiter, parseCsv } from '../../apps/member/src/domain/rules/csvRead.ts';
import { normalizeRegistryDate } from '../../apps/member/src/domain/rules/registry.ts';
import { columnLetters } from './mask.ts';
import { normalizeHeader, ImportAbort } from './readCsv.ts';
import { comparablePhone, normalizePhone } from './phone.ts';
import { looksLikeSerial, serialToIso } from './serial.ts';
import type {
  CellIssue,
  ColumnsConfig,
  LedgerFields,
  LedgerImportV1,
  LedgerRow,
  LedgerYear,
} from './types.ts';

/** Header names are matched ignoring case, spaces, `_`, `-`; month headers ignore leading zeros. */
function normalizeLedgerHeader(header: string): string {
  const key = normalizeHeader(header);
  return /^\d+$/.test(key) ? String(Number(key)) : key;
}

/** A ledger date: an Excel serial number, ISO, `DD.MM.YYYY` or `DD/MM/YYYY`. Null when unreadable. */
export function parseLedgerDate(text: string): string | null {
  const value = text.trim();
  if (value === '') return null;
  if (looksLikeSerial(value)) return serialToIso(Number(value));
  return normalizeRegistryDate(value);
}

/**
 * An amount as a decimal string to integer minor units, without floats. Accepts `12`, `12.5`,
 * `12,50`, `1 200,00`, `1,200.50` and a leading minus. Null for an empty or unreadable cell.
 *
 * A spreadsheet export can carry float noise (`999.9999999999999`). A value with one separator and
 * four to nine decimals is accepted only when it is within 0.000001 of a whole number of cents
 * (the distance is measured in cents), and is then rounded to cents. Any other such value is null.
 * Ten or more decimals is a computed value (leva converted to euro by a formula) and is rounded
 * half up to cents.
 * Exactly three decimals stay a thousands group (`1.200` is twelve hundred).
 */
export function parseAmountMinor(text: string): number | null {
  let value = text.replace(/[\s\u00a0]/g, '');
  if (value === '') return null;
  let negative = false;
  if (value.startsWith('-')) {
    negative = true;
    value = value.slice(1);
  }
  if (!/^[\d.,]+$/.test(value)) return null;
  const noisy = /^(\d+)[.,](\d{4,})$/.exec(value);
  if (noisy) return roundNoisyAmount(noisy[1] as string, noisy[2] as string, negative);
  const commas = value.split(',').length - 1;
  const dots = value.split('.').length - 1;
  const sep = Math.max(value.lastIndexOf(','), value.lastIndexOf('.'));
  let whole = value;
  let fraction = '';
  if (sep >= 0) {
    const tail = value.slice(sep + 1);
    const mixed = commas > 0 && dots > 0;
    const once = commas + dots === 1;
    // One separator with one or two digits after it is the decimal point; a group of three
    // digits is a thousands separator (1.200 and 1,200 are twelve hundred).
    if (tail.length >= 1 && tail.length <= 2 && (once || mixed)) {
      whole = value.slice(0, sep);
      fraction = tail;
    } else if (tail.length !== 3) {
      return null;
    }
  }
  whole = whole.replace(/[.,]/g, '');
  if (!/^\d+$/.test(whole)) return null;
  const minor = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(minor)) return null;
  return negative ? -minor : minor;
}

const NOISE_LIMIT = 10n ** 6n; // 0.000001 = 1 / 1_000_000
const COMPUTED_DECIMALS = 10;

/** Rounds `whole.fraction` (fraction has four or more digits) to cents, or null when it is not noise. */
function roundNoisyAmount(whole: string, fraction: string, negative: boolean): number | null {
  const cents = fraction.slice(0, 2);
  const rest = BigInt(fraction.slice(2));
  const scale = 10n ** BigInt(fraction.length - 2);
  const up = rest * 2n >= scale;
  const distance = up ? scale - rest : rest;
  // Ten or more decimals is a computed value, such as leva converted to euro by a formula
  // (30 / 1.95583 = 15.338756435886555): it is rounded half up to cents, as the conversion is.
  if (fraction.length < COMPUTED_DECIMALS && distance * NOISE_LIMIT > scale) return null;
  const minor = Number(whole) * 100 + Number(cents) + (up ? 1 : 0);
  if (!Number.isSafeInteger(minor)) return null;
  return negative ? -minor : minor;
}

const IDENTITY_KEYS = [
  'demId',
  'city',
  'name',
  'birthDate',
  'years',
  'phone',
  'email',
  'requestedOn',
  'admittedOn',
  'office',
  'guarantor',
  'lodge',
  'orient',
  'phone2',
  'emails',
  'oldDebt',
  'admission',
] as const;
type IdentityKey = (typeof IDENTITY_KEYS)[number];

/** Payment columns of one year block: twelve months, then `Платено` and `Дължимо`. */
const PAYMENT_COLUMNS = 14;

export interface ReadLedgerResult {
  rows: LedgerRow[];
  years: string[];
  issues: CellIssue[];
  unreadableAmounts: number;
  /** Phone cells that fit no known shape, by spreadsheet row and header only. */
  unclearPhones: { row: number; column: string }[];
}

/**
 * Reads the CSV export of the sheet DM26 by position. Row 1 labels the year blocks, row 2 holds the
 * headers, data starts at row 3. The identity headers (`Дьо Моле №` to `Прием (плащ и знак)`) stand
 * once, before the first year label. Each label starts a block of 14 payment columns (`01` to `12`,
 * `Платено`, `Дължимо`). The first block carries the payment headers; in a later block a header cell
 * may be empty, which means "the same as the first block", but a filled one must match.
 *
 * The column headed `Активен член` holds the person's full name, not a flag: it is the ledger name
 * (`fields.name`), and the name feeds suggestions and `create` rows only.
 */
export function readLedger(text: string, config: ColumnsConfig): ReadLedgerResult {
  const records = parseCsv(text, detectDelimiter(text));
  const labels = records[0];
  const headerRow = records[1];
  if (!labels || !headerRow) throw new ImportAbort('The ledger has no header rows');
  const labelPattern = new RegExp(config.ledger.blockLabelPattern);
  const starts: { year: string; col: number }[] = [];
  labels.fields.forEach((cell, col) => {
    const m = labelPattern.exec(cell.trim());
    if (m?.[1]) starts.push({ year: m[1], col });
  });
  const first = starts[0];
  if (!first) throw new ImportAbort('The ledger has no year block labels in row 1');

  const expected = config.ledger.headers.map(normalizeLedgerHeader);
  const identityCount = IDENTITY_KEYS.length;
  const expectedIdentity = expected.slice(0, identityCount);
  const expectedPayment = expected.slice(identityCount);
  if (expectedPayment.length !== PAYMENT_COLUMNS) {
    throw new ImportAbort('columns.json: the ledger headers are not 17 identity and 14 payment');
  }
  const nameHeader = config.ledgerNameColumn;
  if (nameHeader && normalizeLedgerHeader(nameHeader) !== expected[IDENTITY_KEYS.indexOf('name')]) {
    throw new ImportAbort('columns.json: ledgerNameColumn is not the ledger name header');
  }

  const header = (col: number) => normalizeLedgerHeader((headerRow.fields[col] ?? '').trim());
  // Column letters only: a header cell of a real file is never printed.
  const shown = (from: number, to: number) => `${columnLetters(from)} to ${columnLetters(to - 1)}`;
  const details: string[] = [];
  if (first.col !== identityCount || expectedIdentity.some((h, i) => header(i) !== h)) {
    details.push(`identity columns: columns ${shown(0, first.col)}`);
  }
  starts.forEach((start, i) => {
    const next = starts[i + 1];
    const wrong = expectedPayment.some((h, k) => {
      const got = header(start.col + k);
      return i === 0 ? got !== h : got !== '' && got !== h;
    });
    const overlaps = next !== undefined && next.col - start.col < PAYMENT_COLUMNS;
    if (wrong || overlaps) {
      details.push(`block ${start.year}: columns ${shown(start.col, start.col + PAYMENT_COLUMNS)}`);
    }
  });
  if (details.length > 0) {
    throw new ImportAbort('A ledger block does not carry the expected header sequence', details);
  }
  const blocks = starts.map((start) => ({ year: start.year, col: start.col }));

  const issues: CellIssue[] = [];
  let unreadableAmounts = 0;
  const unclearPhones: { row: number; column: string }[] = [];
  const columnLabel = (year: string, header: string) => `${year}/${header}`;
  const headerAt = (idx: number) => config.ledger.headers[idx] ?? '';
  const indexOfKey = (key: IdentityKey) => IDENTITY_KEYS.indexOf(key);

  // A row number is the row of the spreadsheet, not the physical line of the file: a cell with a
  // line break (the header `Прием (плащ и знак)` has one) would shift every later row by one line.
  const sheetRow = new Map<number, number>();
  let extraLines = 0;
  for (const rec of records) {
    sheetRow.set(rec.line, rec.line - extraLines);
    for (const f of rec.fields) extraLines += f.split('\n').length - 1;
  }

  const rows: LedgerRow[] = [];
  for (const record of records.slice(2)) {
    if (record.fields.every((f) => f.trim() === '')) continue;
    const row = sheetRow.get(record.line) ?? record.line;
    const cell = (col: number) => (record.fields[col] ?? '').trim();
    const get = (key: IdentityKey) => cell(indexOfKey(key));
    const dateOf = (key: IdentityKey): string | undefined => {
      const raw = get(key);
      if (raw === '') return undefined;
      const iso = parseLedgerDate(raw);
      if (iso === null) {
        issues.push({
          line: row,
          column: headerAt(indexOfKey(key)),
          problem: 'unreadable date',
        });
        return undefined;
      }
      return iso;
    };
    const amountIssue = (year: string, header: string) => {
      unreadableAmounts += 1;
      issues.push({ line: row, column: columnLabel(year, header), problem: 'unreadable amount' });
    };

    const years: Record<string, LedgerYear> = {};
    blocks.forEach((block, i) => {
      const months: Record<string, number | null> = {};
      const rawMonths: Record<string, string> = {};
      for (let m = 1; m <= 12; m += 1) {
        const month = String(m).padStart(2, '0');
        const raw = cell(block.col + m - 1);
        const minor = parseAmountMinor(raw);
        if (raw !== '' && minor === null) amountIssue(block.year, month);
        rawMonths[month] = raw;
        months[month] = minor;
      }
      const paidRaw = cell(block.col + 12);
      const dueRaw = cell(block.col + 13);
      const paid = parseAmountMinor(paidRaw);
      const due = parseAmountMinor(dueRaw);
      if (paidRaw !== '' && paid === null) amountIssue(block.year, headerAt(identityCount + 12));
      if (dueRaw !== '' && due === null) amountIssue(block.year, headerAt(identityCount + 13));
      // The admission payment stands once among the identity columns; it belongs to the first year.
      const admissionRaw = i === 0 ? get('admission') : '';
      const admission = parseAmountMinor(admissionRaw);
      if (admissionRaw !== '' && admission === null) {
        amountIssue(block.year, headerAt(indexOfKey('admission')));
      }
      const year: LedgerYear = {
        months,
        paidMinor: paid,
        dueMinor: due,
        raw: { admission: admissionRaw, months: rawMonths, paid: paidRaw, due: dueRaw },
      };
      if (admission !== null) year.admission = admission;
      years[block.year] = year;
    });

    const oldDebtRaw = get('oldDebt');
    const oldDebt = parseAmountMinor(oldDebtRaw);
    if (oldDebtRaw !== '' && oldDebt === null) {
      unreadableAmounts += 1;
      issues.push({
        line: row,
        column: headerAt(indexOfKey('oldDebt')),
        problem: 'unreadable amount',
      });
    }

    const fields: LedgerFields = { city: get('city') };
    const optional = (key: Exclude<keyof LedgerFields, 'city'>, value: string | undefined) => {
      if (value) fields[key] = value;
    };
    optional('name', get('name'));
    optional('birthDate', dateOf('birthDate'));
    const phoneOf = (key: 'phone' | 'phone2'): string => {
      const result = normalizePhone(get(key));
      if (!result.clear) unclearPhones.push({ row, column: headerAt(indexOfKey(key)) });
      return result.value;
    };
    optional('phone', phoneOf('phone'));
    optional('email', get('email'));
    optional('requestedOn', dateOf('requestedOn'));
    optional('admittedOn', dateOf('admittedOn'));
    optional('office', get('office'));
    optional('guarantor', get('guarantor'));
    optional('lodge', get('lodge'));
    optional('orient', get('orient'));
    optional('phone2', phoneOf('phone2'));
    optional('emails', get('emails'));

    const demId = get('demId');
    const ledger: LedgerImportV1 = {
      version: 1,
      sheet: config.ledger.sheet,
      row,
      key: { demId: demId === '' ? null : demId },
      fields,
      oldDebtMinor: oldDebt,
      oldDebtRaw,
      years,
    };
    const name = nameHeader && fields.name ? fields.name : null;
    rows.push({ row, demId: ledger.key.demId, name, ledger });
  }
  return { rows, years: blocks.map((b) => b.year), issues, unreadableAmounts, unclearPhones };
}

/** The form in which two values are compared for a difference. */
export function comparable(field: string, value: string): string {
  if (field === 'email' || field === 'emails') return value.trim().toLowerCase();
  if (field === 'phone' || field === 'phone2') return comparablePhone(value);
  if (field === 'birthDate') return parseLedgerDate(value) ?? value.trim();
  return value.trim().toLowerCase();
}
