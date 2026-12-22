import { detectDelimiter, parseCsv } from '../../apps/member/src/domain/rules/csvRead.ts';
import { normalizeRegistryDate } from '../../apps/member/src/domain/rules/registry.ts';
import { normalizeHeader, ImportAbort } from './readCsv.ts';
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

const IDENTITY_KEYS = [
  'demId',
  'city',
  'active',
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

export interface ReadLedgerResult {
  rows: LedgerRow[];
  years: string[];
  issues: CellIssue[];
  unreadableAmounts: number;
}

/**
 * Reads the CSV export of the sheet DM26 by position: row 1 labels each year block, row 2 holds the
 * headers of the block (they repeat in every block), data starts at row 3.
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
  if (starts.length === 0) throw new ImportAbort('The ledger has no year block labels in row 1');

  const nameHeader = config.ledgerNameColumn;
  const expected = config.ledger.headers.map(normalizeLedgerHeader);
  const blocks = starts.map((start, i) => {
    const end = starts[i + 1]?.col ?? headerRow.fields.length;
    const names = headerRow.fields.slice(start.col, end).map((h) => h.trim());
    const cols = names.map((_, k) => start.col + k);
    let nameCol: number | null = null;
    let sequence = names.map((n) => normalizeLedgerHeader(n));
    let sequenceCols = cols;
    if (nameHeader) {
      const at = sequence.indexOf(normalizeLedgerHeader(nameHeader));
      if (at >= 0) {
        nameCol = cols[at] ?? null;
        sequence = sequence.filter((_, k) => k !== at);
        sequenceCols = cols.filter((_, k) => k !== at);
      }
    }
    return { year: start.year, names, sequence, sequenceCols, nameCol };
  });
  const bad = blocks.filter(
    (b) => b.sequence.length !== expected.length || b.sequence.some((h, i) => h !== expected[i]),
  );
  if (bad.length > 0) {
    const details = bad.map((b) => `block ${b.year}: headers ${b.names.join(' | ')}`);
    throw new ImportAbort('A ledger block does not carry the expected header sequence', details);
  }

  const issues: CellIssue[] = [];
  let unreadableAmounts = 0;
  const columnLabel = (year: string, header: string) => `${year}/${header}`;
  const headerAt = (idx: number) => config.ledger.headers[idx] ?? '';
  const indexOfKey = (key: IdentityKey) => IDENTITY_KEYS.indexOf(key);

  const rows: LedgerRow[] = [];
  for (const record of records.slice(2)) {
    if (record.fields.every((f) => f.trim() === '')) continue;
    const cell = (col: number | undefined) =>
      col === undefined ? '' : (record.fields[col] ?? '').trim();
    const perYear = blocks.map((block) => {
      const get = (key: IdentityKey) => cell(block.sequenceCols[indexOfKey(key)]);
      const months: Record<string, string> = {};
      for (let m = 1; m <= 12; m += 1) {
        months[String(m).padStart(2, '0')] = cell(block.sequenceCols[17 + m - 1]);
      }
      return {
        year: block.year,
        name: block.nameCol === null ? '' : cell(block.nameCol),
        get,
        months,
        paid: cell(block.sequenceCols[29]),
        due: cell(block.sequenceCols[30]),
      };
    });

    const latest = (key: IdentityKey): string => {
      for (let i = perYear.length - 1; i >= 0; i -= 1) {
        const value = perYear[i]?.get(key) ?? '';
        if (value !== '') return value;
      }
      return '';
    };
    const dateOf = (key: IdentityKey): string | undefined => {
      const raw = latest(key);
      if (raw === '') return undefined;
      const iso = parseLedgerDate(raw);
      if (iso === null) {
        issues.push({
          line: record.line,
          column: headerAt(indexOfKey(key)),
          problem: 'unreadable date',
        });
        return undefined;
      }
      return iso;
    };

    const blockDifferences: LedgerRow['blockDifferences'] = [];
    for (const key of ['demId', 'city', 'birthDate', 'phone', 'email'] as const) {
      const values = perYear
        .map((y) => ({ year: y.year, value: y.get(key) }))
        .filter((v) => v.value !== '');
      const last = values[values.length - 1];
      for (const v of values.slice(0, -1)) {
        if (last && comparable(key, v.value) !== comparable(key, last.value)) {
          blockDifferences.push({
            field: `${key} (ledger ${v.year} vs ${last.year})`,
            earlier: v.value,
            later: last.value,
          });
          break;
        }
      }
    }

    const years: Record<string, LedgerYear> = {};
    for (const y of perYear) {
      const months: Record<string, number | null> = {};
      for (const [month, raw] of Object.entries(y.months)) {
        const minor = parseAmountMinor(raw);
        if (raw !== '' && minor === null) {
          unreadableAmounts += 1;
          issues.push({
            line: record.line,
            column: columnLabel(y.year, month),
            problem: 'unreadable amount',
          });
        }
        months[month] = minor;
      }
      const admissionRaw = y.get('admission');
      const admission = parseAmountMinor(admissionRaw);
      const paid = parseAmountMinor(y.paid);
      const due = parseAmountMinor(y.due);
      for (const [raw, parsed, header] of [
        [admissionRaw, admission, headerAt(16)],
        [y.paid, paid, headerAt(29)],
        [y.due, due, headerAt(30)],
      ] as const) {
        if (raw !== '' && parsed === null) {
          unreadableAmounts += 1;
          issues.push({
            line: record.line,
            column: columnLabel(y.year, header),
            problem: 'unreadable amount',
          });
        }
      }
      const year: LedgerYear = {
        months,
        paidMinor: paid,
        dueMinor: due,
        raw: { admission: admissionRaw, months: y.months, paid: y.paid, due: y.due },
      };
      if (admission !== null) year.admission = admission;
      years[y.year] = year;
    }

    const oldDebtRaw = latest('oldDebt');
    const oldDebt = parseAmountMinor(oldDebtRaw);
    if (oldDebtRaw !== '' && oldDebt === null) {
      unreadableAmounts += 1;
      issues.push({ line: record.line, column: headerAt(15), problem: 'unreadable amount' });
    }

    const fields: LedgerFields = { city: latest('city'), active: latest('active') };
    const optional = (
      key: Exclude<keyof LedgerFields, 'city' | 'active'>,
      value: string | undefined,
    ) => {
      if (value) fields[key] = value;
    };
    optional('birthDate', dateOf('birthDate'));
    optional('phone', latest('phone'));
    optional('email', latest('email'));
    optional('requestedOn', dateOf('requestedOn'));
    optional('admittedOn', dateOf('admittedOn'));
    optional('office', latest('office'));
    optional('guarantor', latest('guarantor'));
    optional('lodge', latest('lodge'));
    optional('orient', latest('orient'));
    optional('phone2', latest('phone2'));
    optional('emails', latest('emails'));

    const demId = latest('demId');
    const ledger: LedgerImportV1 = {
      version: 1,
      sheet: config.ledger.sheet,
      row: record.line,
      key: { demId: demId === '' ? null : demId },
      fields,
      oldDebtMinor: oldDebt,
      oldDebtRaw,
      years,
    };
    let name: string | null = null;
    if (nameHeader) {
      for (let i = perYear.length - 1; i >= 0 && name === null; i -= 1) {
        const value = perYear[i]?.name ?? '';
        if (value !== '') name = value;
      }
    }
    rows.push({ row: record.line, demId: ledger.key.demId, name, ledger, blockDifferences });
  }
  return { rows, years: blocks.map((b) => b.year), issues, unreadableAmounts };
}

/** The form in which two block values are compared for a difference. */
export function comparable(field: string, value: string): string {
  if (field === 'email' || field === 'emails') return value.trim().toLowerCase();
  if (field === 'phone' || field === 'phone2') return value.replace(/\D/g, '');
  if (field === 'birthDate') return parseLedgerDate(value) ?? value.trim();
  return value.trim().toLowerCase();
}
