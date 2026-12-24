import { readFileSync } from 'node:fs';

import { detectDelimiter, parseCsv } from '../../apps/member/src/domain/rules/csvRead.ts';
import { stripLeadingApostrophe } from './phone.ts';
import type { ColumnsConfig, CsvColumn, CsvPersonRow } from './types.ts';

/** Case, spaces, underscores and hyphens are ignored when headers are matched. */
export function normalizeHeader(header: string): string {
  return header
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
}

export class ImportAbort extends Error {
  readonly details: string[];
  constructor(message: string, details: string[] = []) {
    super(message);
    this.name = 'ImportAbort';
    this.details = details;
  }
}

export interface ReadCsvResult {
  /** Header names exactly as in the file. */
  headers: string[];
  /** The file header resolved to its column definition (null when unmapped). */
  columnOf: (CsvColumn | null)[];
  rows: CsvPersonRow[];
  /** Headers of the file with no mapped field: kept whole in extra_columns. */
  unmapped: string[];
  /** Mapped headers that the file does not have. */
  missing: string[];
  headerCount: number;
  warnings: string[];
}

export function readTextFile(path: string): string {
  const text = readFileSync(path, 'utf8');
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** Checks `columns.json` itself: a target mapped twice, or a header listed twice, is a mistake. */
export function checkColumnsConfig(config: ColumnsConfig): void {
  const seenHeaders = new Set<string>();
  const seenTargets = new Set<string>();
  const problems: string[] = [];
  for (const column of config.csv.columns) {
    const key = normalizeHeader(column.header);
    if (seenHeaders.has(key)) problems.push(`header listed twice: ${column.header}`);
    seenHeaders.add(key);
    if (column.target !== 'extra') {
      const target = `${column.target}|${column.degree ?? ''}`;
      if (seenTargets.has(target)) problems.push(`target mapped twice: ${column.target}`);
      seenTargets.add(target);
    }
  }
  for (const required of config.csv.required) {
    if (!seenHeaders.has(normalizeHeader(required))) {
      problems.push(`required header is not in columns.json: ${required}`);
    }
  }
  if (problems.length > 0) throw new ImportAbort('columns.json is inconsistent', problems);
}

export function readCsv(text: string, config: ColumnsConfig): ReadCsvResult {
  const records = parseCsv(text, detectDelimiter(text));
  const head = records[0];
  if (!head) throw new ImportAbort('The CSV is empty');
  const headers = head.fields.map((h) => h.trim());
  const byKey = new Map<string, CsvColumn>();
  for (const column of config.csv.columns) byKey.set(normalizeHeader(column.header), column);

  const columnOf: (CsvColumn | null)[] = [];
  const seen = new Map<string, string>();
  const duplicates: string[] = [];
  for (const header of headers) {
    const key = normalizeHeader(header);
    const column = byKey.get(key) ?? null;
    columnOf.push(column);
    if (seen.has(key)) duplicates.push(header);
    seen.set(key, header);
  }
  if (duplicates.length > 0) {
    throw new ImportAbort('A header is mapped twice', duplicates);
  }
  const fileKeys = new Set(seen.keys());
  const missingRequired = config.csv.required.filter((r) => !fileKeys.has(normalizeHeader(r)));
  if (missingRequired.length > 0) {
    throw new ImportAbort('A required column is missing', missingRequired);
  }

  const warnings: string[] = [];
  if (headers.length !== config.csv.expectedCount) {
    warnings.push(`The CSV has ${headers.length} headers, ${config.csv.expectedCount} expected`);
  }
  const unmapped = headers.filter((_, i) => columnOf[i] === null);
  const missing = config.csv.columns
    .filter((c) => !fileKeys.has(normalizeHeader(c.header)))
    .map((c) => c.header);

  const rows: CsvPersonRow[] = [];
  for (const record of records.slice(1)) {
    if (record.fields.every((f) => f.trim() === '')) continue;
    const cells: Record<string, string> = {};
    headers.forEach((header, i) => {
      cells[header] = stripLeadingApostrophe((record.fields[i] ?? '').trim()).trim();
    });
    rows.push({ line: record.line, cells });
  }
  return {
    headers,
    columnOf,
    rows,
    unmapped,
    missing,
    headerCount: headers.length,
    warnings,
  };
}
