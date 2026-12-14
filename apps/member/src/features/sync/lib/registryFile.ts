import type { RegistryRowInput } from '@/domain';
import { registryRowSchema, REGISTRY_ROW_LIMITS } from '@/domain/schemas';
import { detectDelimiter, parseCsv, type CsvRecord } from '@/domain/rules/csvRead';
import { CONTACT_HEADER_PATTERN, normalizeRegistryDate } from '@/domain/rules/registry';

import { sha256Hex } from './fileHash';

/**
 * Client pipeline for the DI export: read, parse, map the header, check every row. Nothing here
 * sends, stores or logs anything. Problems carry the line and the column and NEVER the cell value.
 */

export const MAX_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_FILE_ROWS = REGISTRY_ROW_LIMITS.rows;

export type RegistryProblemCode =
  | 'tooLarge'
  | 'empty'
  | 'missingColumn'
  | 'contactColumn'
  | 'tooManyRows'
  | 'duplicateRow'
  | 'duplicateColumn'
  | 'required'
  | 'invalidDate'
  | 'invalidValue'
  | 'tooLong';

export interface RegistryProblem {
  /** 1-based line of the file (the header is line 1); null for a whole-file problem. */
  line: number | null;
  /** Canonical column name, or the header text for a contact column; null when not about a column. */
  column: string | null;
  code: RegistryProblemCode;
}

const REQUIRED_COLUMNS = [
  'dem_id',
  'first_name',
  'last_name',
  'birth_date',
  'chapter_code',
] as const;

/** Header aliases: case, spaces, underscores and hyphens are ignored. */
const ALIASES: Record<string, string> = {
  externalref: 'external_ref',
  ref: 'external_ref',
  reference: 'external_ref',
  demid: 'dem_id',
  demolayid: 'dem_id',
  firstname: 'first_name',
  lastname: 'last_name',
  surname: 'last_name',
  birthdate: 'birth_date',
  dateofbirth: 'birth_date',
  dob: 'birth_date',
  chaptercode: 'chapter_code',
  chapter: 'chapter_code',
  positioncode: 'position_code',
  position: 'position_code',
  positiontitleen: 'position_title_en',
  positiontitle: 'position_title_en',
  positiontitlebg: 'position_title_bg',
  membertype: 'member_type',
  type: 'member_type',
  parentalconsentdate: 'parental_consent_date',
  registrystatus: 'registry_status',
  status: 'registry_status',
  rowno: 'row_no',
};

const normalizeHeaderName = (header: string): string =>
  header
    .replace(/^\uFEFF/, '')
    .toLowerCase()
    .replace(/[\s_-]+/g, '');

/** Canonical column name for a header cell, or null when it is not a known column. */
export function mapHeaderName(header: string): string | null {
  return ALIASES[normalizeHeaderName(header)] ?? null;
}

export interface MappedHeader {
  /** Canonical column name → index in the record. */
  index: Map<string, number>;
  /** Header names that are not known columns (header text only, never row values). */
  ignored: string[];
  contact: string[];
  problems: RegistryProblem[];
}

/** Maps the header row (`mapHeader(row)`): aliases, unknown columns, contact columns. */
export function mapHeader(headerRow: readonly string[]): MappedHeader {
  const index = new Map<string, number>();
  const ignored: string[] = [];
  const contact: string[] = [];
  const problems: RegistryProblem[] = [];
  headerRow.forEach((raw, position) => {
    const header = raw.replace(/^\uFEFF/, '').trim();
    if (header === '') return;
    if (CONTACT_HEADER_PATTERN.test(header)) {
      contact.push(header);
      problems.push({ line: 1, column: header, code: 'contactColumn' });
      return;
    }
    const canonical = mapHeaderName(header);
    if (!canonical) {
      ignored.push(header);
      return;
    }
    if (index.has(canonical)) {
      problems.push({ line: 1, column: canonical, code: 'duplicateColumn' });
      return;
    }
    index.set(canonical, position);
  });
  for (const column of REQUIRED_COLUMNS) {
    if (!index.has(column)) problems.push({ line: 1, column, code: 'missingColumn' });
  }
  return { index, ignored, contact, problems };
}

export interface RegistryRowsResult {
  rows: RegistryRowInput[];
  problems: RegistryProblem[];
  ignoredColumns: string[];
  contactColumns: string[];
}

const CAMEL_TO_COLUMN: Record<string, string> = {
  rowNo: 'row_no',
  externalRef: 'external_ref',
  demId: 'dem_id',
  firstName: 'first_name',
  lastName: 'last_name',
  birthDate: 'birth_date',
  chapterCode: 'chapter_code',
  positionCode: 'position_code',
  positionTitleEn: 'position_title_en',
  positionTitleBg: 'position_title_bg',
  memberType: 'member_type',
  parentalConsentDate: 'parental_consent_date',
  registryStatus: 'registry_status',
};

/**
 * Turns parsed CSV records (header first) into rows. Header problems stop the row checks. The
 * result holds every problem found, in file order.
 */
export function toRegistryRows(records: readonly CsvRecord[]): RegistryRowsResult {
  const [header, ...data] = records;
  if (!header) {
    return {
      rows: [],
      problems: [{ line: null, column: null, code: 'empty' }],
      ignoredColumns: [],
      contactColumns: [],
    };
  }
  const mapped = mapHeader(header.fields);
  const result: RegistryRowsResult = {
    rows: [],
    problems: [...mapped.problems],
    ignoredColumns: mapped.ignored,
    contactColumns: mapped.contact,
  };
  if (mapped.problems.length > 0) return result;
  if (data.length === 0) {
    result.problems.push({ line: null, column: null, code: 'empty' });
    return result;
  }
  if (data.length > MAX_FILE_ROWS) {
    result.problems.push({ line: null, column: null, code: 'tooManyRows' });
    return result;
  }

  const cell = (record: CsvRecord, column: string): string => {
    const at = mapped.index.get(column);
    return at === undefined ? '' : (record.fields[at] ?? '').trim();
  };
  const seenRowNo = new Set<number>();

  for (const record of data) {
    const before = result.problems.length;
    const problem = (column: string, code: RegistryProblemCode) =>
      result.problems.push({ line: record.line, column, code });

    let rowNo = record.line;
    if (mapped.index.has('row_no')) {
      const text = cell(record, 'row_no');
      const parsed = /^\d+$/.test(text) ? Number(text) : 0;
      if (parsed < 1) problem('row_no', 'invalidValue');
      else rowNo = parsed;
    }
    if (seenRowNo.has(rowNo)) problem('row_no', 'duplicateRow');
    seenRowNo.add(rowNo);

    const birthText = cell(record, 'birth_date');
    const birthDate = normalizeRegistryDate(birthText);
    if (birthText !== '' && !birthDate) problem('birth_date', 'invalidDate');
    const consentText = cell(record, 'parental_consent_date');
    const consentDate = consentText === '' ? null : normalizeRegistryDate(consentText);
    if (consentText !== '' && !consentDate) problem('parental_consent_date', 'invalidDate');

    const demId = cell(record, 'dem_id');
    const candidate = {
      rowNo,
      externalRef: cell(record, 'external_ref') || demId,
      demId,
      firstName: cell(record, 'first_name'),
      lastName: cell(record, 'last_name'),
      birthDate: birthDate ?? '',
      chapterCode: cell(record, 'chapter_code'),
      positionCode: cell(record, 'position_code'),
      positionTitleEn: cell(record, 'position_title_en'),
      positionTitleBg: cell(record, 'position_title_bg'),
      memberType: cell(record, 'member_type').toLowerCase() || 'active',
      parentalConsentDate: consentDate,
      registryStatus: cell(record, 'registry_status').toLowerCase() || 'active',
    };
    const parsed = registryRowSchema.safeParse(candidate);
    if (!parsed.success) {
      const reported = new Set<string>();
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? '');
        const column = CAMEL_TO_COLUMN[key];
        if (!column || reported.has(column)) continue;
        // Date problems were reported above, with a more precise reason.
        if (column === 'birth_date' && birthText !== '' && !birthDate) continue;
        reported.add(column);
        const value = (candidate as Record<string, unknown>)[key];
        const code: RegistryProblemCode =
          value === '' || value === null || value === undefined
            ? 'required'
            : issue.code === 'too_big'
              ? 'tooLong'
              : column === 'birth_date'
                ? 'invalidDate'
                : 'invalidValue';
        problem(column, code);
      }
    } else if (result.problems.length === before) {
      result.rows.push({
        ...parsed.data,
        positionCode: parsed.data.positionCode ?? null,
        positionTitleEn: parsed.data.positionTitleEn ?? null,
        positionTitleBg: parsed.data.positionTitleBg ?? null,
        parentalConsentDate: parsed.data.parentalConsentDate ?? null,
      });
    }
  }
  return result;
}

export type ReadFileResult =
  { ok: true; records: CsvRecord[] } | { ok: false; problem: RegistryProblem };

/** Reads the file (size cap, BOM, delimiter `,` or `;`, UTF-8) and parses it into records. */
export async function readRegistryFile(file: Blob): Promise<ReadFileResult> {
  if (file.size > MAX_FILE_BYTES) {
    return { ok: false, problem: { line: null, column: null, code: 'tooLarge' } };
  }
  const text = (await file.text()).replace(/^\uFEFF/, '');
  return { ok: true, records: parseCsv(text, detectDelimiter(text)) };
}

export interface RegistryFileCheck {
  filename: string;
  size: number;
  sha256: string;
  rows: RegistryRowInput[];
  problems: RegistryProblem[];
  ignoredColumns: string[];
  contactColumns: string[];
  /** Rows per chapter code, for the summary. */
  chapterCounts: Array<{ code: string; count: number }>;
}

/** Everything the browser checks before anything is sent. */
export async function checkRegistryFile(file: File): Promise<RegistryFileCheck> {
  const sha256 = await sha256Hex(file);
  const base = { filename: file.name, size: file.size, sha256 };
  const read = await readRegistryFile(file);
  if (!read.ok) {
    return {
      ...base,
      rows: [],
      problems: [read.problem],
      ignoredColumns: [],
      contactColumns: [],
      chapterCounts: [],
    };
  }
  const result = toRegistryRows(read.records);
  const counts = new Map<string, number>();
  for (const row of result.rows)
    counts.set(row.chapterCode, (counts.get(row.chapterCode) ?? 0) + 1);
  return {
    ...base,
    ...result,
    chapterCounts: [...counts]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([code, count]) => ({ code, count })),
  };
}
