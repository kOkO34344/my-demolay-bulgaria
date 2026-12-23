import { createHash } from 'node:crypto';

import { normalizeRegistryDate } from '../../apps/member/src/domain/rules/registry.ts';
import { normalizePhone } from './phone.ts';
import { maskCell } from './mask.ts';
import { comparable } from './readLedger.ts';
import { ImportAbort, normalizeHeader, type ReadCsvResult } from './readCsv.ts';
import { toCyrillic, toLatin, nameKey } from './translit.ts';
import type {
  CellIssue,
  ChapterCodes,
  ColumnsConfig,
  CsvColumn,
  LedgerImportV1,
  LedgerRow,
  Overrides,
  PersonPayload,
} from './types.ts';

export const MEMBER_TYPES = ['active', 'senior', 'advisor'] as const;
export type MemberType = (typeof MEMBER_TYPES)[number];

const ARRAY_TARGETS = new Set([
  'core.positions',
  'restricted.awards',
  'restricted.advisory_council_history',
  'restricted.lcc_courses',
  'restricted.di_history',
  'restricted.di_sessions',
  'restricted.social_networks',
  'restricted.children',
]);
const MAX_ENTRIES: Record<string, number> = { 'core.positions': 20 };
const DEFAULT_MAX_ENTRIES = 100;
const DATE_TARGETS = new Set(['core.birth_date', 'core.majority_on']);

/** Fields of `overrides.set` and where they land. */
const SET_CORE = new Set([
  'first_name_en',
  'middle_name_en',
  'last_name_en',
  'first_name_bg',
  'middle_name_bg',
  'last_name_bg',
  'member_type',
  'di_status',
  'advisor_status',
  'chapter_code',
  'majority_on',
  'birth_date',
  'email',
  'phone',
  'address_line',
  'city',
  'postal_code',
  'country',
]);
const SET_RESTRICTED = new Set([
  'belief_answer',
  'sponsor_names',
  'sponsor_lodge',
  'sponsor_lodge_town',
]);

export interface Discrepancy {
  demId: string;
  field: string;
  csvValue: string;
  ledgerValue: string;
}

export interface MergedPerson {
  importKey: string;
  demId: string | null;
  /** The CSV line, or the ledger row for a person created from the ledger. */
  line: number;
  origin: 'csv' | 'ledger';
  core: Record<string, unknown>;
  restricted: Record<string, unknown>;
  extraColumns: Record<string, string>;
  ledger?: LedgerImportV1;
  payload: PersonPayload;
}

export interface MergeInput {
  csv: ReadCsvResult;
  ledgerRows: LedgerRow[];
  overrides: Overrides;
  config: ColumnsConfig;
  chapterCodes: ChapterCodes;
  now: Date;
}

export interface MergeResult {
  people: MergedPerson[];
  discrepancies: Discrepancy[];
  unmatched: LedgerRow[];
  ambiguous: LedgerRow[];
  /** Ledger rows without a DeM ID and not named by `match` or `create`. */
  noIdUnresolved: LedgerRow[];
  /** Ledger rows without a DeM ID (all of them). */
  noId: LedgerRow[];
  createdFromLedger: LedgerRow[];
  excludedIds: string[];
  dateIssues: CellIssue[];
  /** CSV phone cells that fit no known shape: DeM ID and header only. */
  unclearPhones: { key: string; column: string }[];
  chapterSources: { listedOrgNo: number; primaryChapter: number };
  dualChapterCount: number;
  statuses: string[];
  unusedSet: string[];
}

/** An unmapped header that names a phone (Alternate Phone, Parent/guardian 1 Phone, ...). */
function isPhoneHeader(header: string): boolean {
  return normalizeHeader(header).includes('phone');
}

export function emptyToNull(value: string | undefined): string | null {
  return value === undefined || value.trim() === '' ? null : value.trim();
}

/** Splits a multi-value cell on newline or `;`. */
export function splitMulti(text: string): string[] {
  return text
    .split(/\r\n|\n|\r|;/)
    .map((part) => part.trim())
    .filter((part) => part !== '');
}

function parseDateText(text: string): string | null {
  const iso = normalizeRegistryDate(text);
  if (iso) return iso;
  return null;
}

function parseBool(text: string): boolean | null {
  const t = text.trim().toLowerCase();
  if (t === '') return null;
  if (['y', 'yes', 'true', '1', 'да'].includes(t)) return true;
  if (['n', 'no', 'false', '0', 'не'].includes(t)) return false;
  return null;
}

export function parseParentStatus(text: string): string | null {
  const t = text.trim().toLowerCase();
  if (t === '') return null;
  const mason = /mason|масон/.test(t);
  const demolay = /demolay|деmolay|демолей|senior|сеньор/.test(t);
  if (/\bboth\b|и двата/.test(t) || (mason && demolay)) return 'both';
  if (mason) return 'mason';
  if (demolay) return 'senior_demolay';
  if (/^(no|none|neither|не|нито)/.test(t)) return 'neither';
  return 'unknown';
}

function arrayEntry(target: string, raw: string): Record<string, unknown> {
  switch (target) {
    case 'restricted.awards': {
      const m = /^(.*?)\s*[(\-–]\s*(\d{1,2}[./]\d{1,2}[./]\d{4}|\d{4}-\d{2}-\d{2})\)?$/.exec(raw);
      const on = m?.[2] ? parseDateText(m[2]) : null;
      return m?.[1] && on ? { name: m[1], on, raw } : { name: raw, raw };
    }
    case 'restricted.children': {
      const m = /^(.*?)\s*[(,]\s*(\d{4})\)?$/.exec(raw);
      return m?.[1] ? { name: m[1], birthYear: Number(m[2]), raw } : { name: raw, raw };
    }
    case 'restricted.social_networks': {
      const m = /^([^:]+?)\s*[:\-]\s*(\S.*)$/.exec(raw);
      return m?.[1] && m[2] ? { network: m[1], handle: m[2], raw } : { raw };
    }
    case 'core.positions': {
      const code = /#(\d{6})/.exec(raw)?.[1];
      return code ? { title: raw, chapterCode: code, raw } : { title: raw, raw };
    }
    default:
      return { text: raw, raw };
  }
}

/** Splits a cell into the entries of its target; never drops text (the excess goes into one entry). */
export function toEntries(target: string, text: string): Record<string, unknown>[] {
  const parts = splitMulti(text);
  const entries = parts.map((part) => arrayEntry(target, part));
  const max = MAX_ENTRIES[target] ?? DEFAULT_MAX_ENTRIES;
  if (entries.length <= max) return entries;
  const rest = parts.slice(max - 1).join('; ');
  return [...entries.slice(0, max - 1), { raw: rest }];
}

export function ageOn(birthDate: string, now: Date): number {
  const [y, m, d] = birthDate.split('-').map(Number) as [number, number, number];
  let age = now.getUTCFullYear() - y;
  const month = now.getUTCMonth() + 1;
  if (month < m || (month === m && now.getUTCDate() < d)) age -= 1;
  return age;
}

/** Advisor 1, a current Master Councilor position in the CSV 2, everyone else 3 (never the ledger). */
export function suggestedWave(memberType: string, positions: unknown): 1 | 2 | 3 {
  if (memberType === 'advisor') return 1;
  if (Array.isArray(positions)) {
    for (const p of positions as { title?: unknown }[]) {
      if (typeof p.title === 'string' && /master\s+councill?or|мастер\s+съветник/i.test(p.title)) {
        return 2;
      }
    }
  }
  return 3;
}

export function deriveMemberType(
  advisorStatus: string | null,
  diStatus: string | null,
  birthDate: string | null,
  now: Date,
): MemberType {
  if (advisorStatus && !/^(none|n\/a|no|-)$/i.test(advisorStatus)) return 'advisor';
  if (diStatus && /senior/i.test(diStatus)) return 'senior';
  if (birthDate && ageOn(birthDate, now) >= 21) return 'senior';
  return 'active';
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export function sourceHash(payload: Omit<PersonPayload, 'sourceHash'>): string {
  return createHash('sha256').update(canonicalJson(payload)).digest('hex');
}

export function parseOverrides(json: unknown): Overrides {
  const empty: Overrides = { exclude: [], set: {}, match: {}, create: [] };
  if (json === null || json === undefined) return empty;
  if (typeof json !== 'object' || Array.isArray(json)) {
    throw new ImportAbort('The overrides file must be a JSON object');
  }
  const o = json as Record<string, unknown>;
  const problems: string[] = [];
  const known = new Set(['exclude', 'set', 'match', 'create']);
  // A key that starts with `_` is a comment (for example `_note`) and is ignored.
  for (const key of Object.keys(o)) {
    if (!key.startsWith('_') && !known.has(key)) problems.push(`unknown key: ${key}`);
  }
  const strings = (v: unknown, name: string): string[] => {
    if (v === undefined) return [];
    if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) {
      problems.push(`${name} must be a list of text`);
      return [];
    }
    return v as string[];
  };
  const exclude = strings(o.exclude, 'exclude');
  const create = strings(o.create, 'create');
  const match: Record<string, string> = {};
  if (o.match !== undefined) {
    if (typeof o.match !== 'object' || o.match === null || Array.isArray(o.match)) {
      problems.push('match must be an object');
    } else {
      for (const [k, v] of Object.entries(o.match)) {
        if (typeof v !== 'string') problems.push(`match.${k} must be text`);
        else match[k] = v;
      }
    }
  }
  const set: Overrides['set'] = {};
  if (o.set !== undefined) {
    if (typeof o.set !== 'object' || o.set === null || Array.isArray(o.set)) {
      problems.push('set must be an object');
    } else {
      for (const [id, fields] of Object.entries(o.set)) {
        if (typeof fields !== 'object' || fields === null || Array.isArray(fields)) {
          problems.push(`set.${id} must be an object`);
          continue;
        }
        for (const field of Object.keys(fields)) {
          if (field !== 'wave' && !SET_CORE.has(field) && !SET_RESTRICTED.has(field)) {
            problems.push(`set.${id}: field not allowed: ${field}`);
          }
        }
        set[id] = fields as Record<string, unknown>;
      }
    }
  }
  if (problems.length > 0) throw new ImportAbort('The overrides file is not valid', problems);
  return { exclude, set, match, create };
}

function chapterCodeFromCsv(
  listed: string,
  primary: string,
  codes: ChapterCodes,
): {
  code: string | null;
  source: 'listedOrgNo' | 'primaryChapter' | null;
  unknown: string | null;
} {
  const l = listed.replace(/^#/, '').trim();
  if (l !== '' && codes.codes[l]) return { code: l, source: 'listedOrgNo', unknown: null };
  const p = /#(\d{6})/.exec(primary)?.[1] ?? null;
  if (p && codes.codes[p]) return { code: p, source: 'primaryChapter', unknown: null };
  return { code: null, source: null, unknown: p ?? (l !== '' ? l : null) };
}

function chapterCodeByCity(city: string, codes: ChapterCodes): string | null {
  const key = city.trim().toLowerCase();
  if (key === '') return null;
  for (const [code, entry] of Object.entries(codes.codes)) {
    if (entry.city && entry.city.toLowerCase() === key) return code;
  }
  return null;
}

interface HeaderIndex {
  headerOf: Map<string, string>;
}

function indexHeaders(csv: ReadCsvResult): HeaderIndex {
  const headerOf = new Map<string, string>();
  csv.headers.forEach((header, i) => {
    const column = csv.columnOf[i];
    if (column && column.target !== 'extra') {
      headerOf.set(`${column.target}|${column.degree ?? ''}`, header);
    }
  });
  return { headerOf };
}

function splitName(name: string): { first: string; middle: string | null; last: string } {
  const parts = name.trim().split(/\s+/);
  const first = parts[0] ?? '';
  const last = parts.length > 1 ? (parts[parts.length - 1] ?? '') : '';
  const middle = parts.length > 2 ? parts.slice(1, -1).join(' ') : null;
  return { first, middle, last };
}

export function merge(input: MergeInput): MergeResult {
  const { csv, chapterCodes, overrides, now } = input;
  const { headerOf } = indexHeaders(csv);
  const get = (cells: Record<string, string>, target: string, degree = ''): string => {
    const header = headerOf.get(`${target}|${degree}`);
    return header === undefined ? '' : (cells[header] ?? '');
  };
  const dateIssues: CellIssue[] = [];
  const unclearPhones: { key: string; column: string }[] = [];
  const problems: string[] = [];
  const phoneOf = (value: string, key: string, column: string): string => {
    const result = normalizePhone(value);
    if (!result.clear) unclearPhones.push({ key, column });
    return result.value;
  };
  const dualHeader = csv.headers.find((h) => normalizeHeader(h) === 'dualchapter');
  const primaryHeader = csv.headers.find((h) => normalizeHeader(h) === 'primarychapter');
  const excludeSet = new Set(overrides.exclude);
  const excludedIds: string[] = [];
  const seenIds = new Map<string, number>();
  const duplicateLines: string[] = [];
  const missingIdLines: string[] = [];
  const noChapterLines: string[] = [];
  const unknownCodes = new Set<string>();
  const chapterSources = { listedOrgNo: 0, primaryChapter: 0 };
  let dualChapterCount = 0;
  const statuses = new Set<string>();
  const people: MergedPerson[] = [];

  for (const row of csv.rows) {
    const demId = get(row.cells, 'core.dem_id').trim();
    if (demId === '') {
      missingIdLines.push(`line ${row.line}`);
      continue;
    }
    if (seenIds.has(demId)) {
      duplicateLines.push(`lines ${seenIds.get(demId)} and ${row.line}`);
      continue;
    }
    seenIds.set(demId, row.line);
    if (excludeSet.has(demId)) {
      excludedIds.push(demId);
      continue;
    }

    const core: Record<string, unknown> = { import_key: demId, dem_id: demId };
    const restricted: Record<string, unknown> = {};
    const extraColumns: Record<string, string> = {};
    const degreeDates: Record<string, unknown>[] = [];

    csv.headers.forEach((header, i) => {
      const column: CsvColumn | null = csv.columnOf[i] ?? null;
      const value = row.cells[header] ?? '';
      if (column === null || column.target === 'extra') {
        extraColumns[header] = isPhoneHeader(header) ? phoneOf(value, demId, header) : value;
        return;
      }
      const target = column.target;
      const [scope, name] = target.split('.') as ['core' | 'restricted', string];
      const store = scope === 'core' ? core : restricted;
      if (column.degree) {
        if (value === '') return;
        const on = parseDateText(value);
        if (on) degreeDates.push({ degree: column.degree, on });
        else {
          dateIssues.push({ line: row.line, column: header, problem: 'unreadable date' });
          degreeDates.push({ degree: column.degree, raw: value });
        }
        return;
      }
      if (ARRAY_TARGETS.has(target)) {
        store[name] = toEntries(target, value);
      } else if (DATE_TARGETS.has(target)) {
        const iso = value === '' ? null : parseDateText(value);
        if (value !== '' && iso === null) {
          dateIssues.push({ line: row.line, column: header, problem: 'unreadable date' });
        }
        store[name] = iso;
      } else if (target === 'restricted.is_mason') {
        store[name] = parseBool(value);
      } else if (name === 'parent1_status' || name === 'parent2_status') {
        store[name] = parseParentStatus(value);
      } else if (name === 'email') {
        store[name] = emptyToNull(value)?.toLowerCase() ?? null;
      } else if (target === 'core.phone') {
        store[name] = emptyToNull(phoneOf(value, demId, header));
      } else {
        store[name] = emptyToNull(value);
      }
    });
    restricted.degree_dates = degreeDates;
    if (core.positions === undefined) core.positions = [];

    const dual = dualHeader ? (row.cells[dualHeader] ?? '') : '';
    if (dual !== '') dualChapterCount += 1;

    const chapter = chapterCodeFromCsv(
      get(row.cells, 'core.chapter_code'),
      primaryHeader ? (row.cells[primaryHeader] ?? '') : '',
      chapterCodes,
    );
    if (chapter.code === null) {
      if (chapter.unknown) unknownCodes.add(chapter.unknown);
      else noChapterLines.push(`line ${row.line}`);
    } else {
      core.chapter_code = chapter.code;
      if (chapter.source) chapterSources[chapter.source] += 1;
    }

    if (typeof core.di_status === 'string') statuses.add(core.di_status);
    core.source = 'di_csv';
    core.ledger_matched = false;
    people.push({
      importKey: demId,
      demId,
      line: row.line,
      origin: 'csv',
      core,
      restricted,
      extraColumns,
      payload: undefined as unknown as PersonPayload,
    });
  }
  if (missingIdLines.length > 0)
    problems.push(`rows without a DeMolay ID: ${missingIdLines.join(', ')}`);
  if (duplicateLines.length > 0)
    problems.push(`a DeMolay ID appears twice: ${duplicateLines.join('; ')}`);
  if (noChapterLines.length > 0)
    problems.push(`rows with no chapter code: ${noChapterLines.join(', ')}`);
  if (unknownCodes.size > 0) {
    // Count and masked forms (three characters and the length): a cell is never printed whole.
    problems.push(
      `chapter codes that do not resolve: ${unknownCodes.size} (${[...unknownCodes].sort().map(maskCell).join(', ')})`,
    );
  }
  if (problems.length > 0) throw new ImportAbort('The CSV cannot be imported', problems);

  // ---- Ledger matching -------------------------------------------------------------------
  const byDemId = new Map(people.map((p) => [p.demId as string, p]));
  const assignments = new Map<string, LedgerRow[]>();
  const unmatched: LedgerRow[] = [];
  const noId: LedgerRow[] = [];
  const noIdUnresolved: LedgerRow[] = [];
  const createdFromLedger: LedgerRow[] = [];
  const createSet = new Set(overrides.create);
  const matchProblems: string[] = [];
  for (const [key, target] of Object.entries(overrides.match)) {
    if (!byDemId.has(target))
      matchProblems.push(`match ${key} names a DeMolay ID that is not in the CSV run`);
  }
  if (matchProblems.length > 0)
    throw new ImportAbort('The overrides file is not valid', matchProblems);

  const ledgerRowsToCreate: LedgerRow[] = [];
  for (const lrow of input.ledgerRows) {
    const key = `ledger-row-${lrow.row}`;
    if (lrow.demId === null) noId.push(lrow);
    const forced = overrides.match[key];
    if (forced) {
      const list = assignments.get(forced) ?? [];
      list.push(lrow);
      assignments.set(forced, list);
    } else if (createSet.has(key)) {
      ledgerRowsToCreate.push(lrow);
    } else if (lrow.demId === null) {
      noIdUnresolved.push(lrow);
    } else if (excludeSet.has(lrow.demId)) {
      // The CSV person is excluded on purpose: the ledger row goes with them.
    } else if (byDemId.has(lrow.demId)) {
      const list = assignments.get(lrow.demId) ?? [];
      list.push(lrow);
      assignments.set(lrow.demId, list);
    } else {
      unmatched.push(lrow);
    }
  }

  const discrepancies: Discrepancy[] = [];
  const ambiguous: LedgerRow[] = [];
  for (const [demId, rows] of assignments) {
    if (rows.length > 1) {
      ambiguous.push(...rows);
      continue;
    }
    const lrow = rows[0] as LedgerRow;
    const person = byDemId.get(demId) as MergedPerson;
    applyLedger(person, lrow, chapterCodes, discrepancies);
  }
  ambiguous.sort((a, b) => a.row - b.row);

  // ---- People created from the ledger -----------------------------------------------------
  const createProblems: string[] = [];
  for (const lrow of ledgerRowsToCreate) {
    const key = `ledger-row-${lrow.row}`;
    const code = chapterCodeByCity(lrow.ledger.fields.city, chapterCodes);
    const fields = lrow.ledger.fields;
    const core: Record<string, unknown> = {
      import_key: key,
      dem_id: null,
      // Null when the town does not resolve: `set.<key>.chapter_code` must then supply it.
      chapter_code: code,
      birth_date: fields.birthDate ?? null,
      email: fields.email?.toLowerCase() ?? null,
      phone: fields.phone ?? null,
      positions: [],
      source: 'ledger',
      ledger_matched: true,
    };
    if (lrow.name) {
      const cyr = /\p{Script=Cyrillic}/u.test(lrow.name);
      const bg = cyr ? lrow.name : toCyrillic(lrow.name);
      const en = cyr ? toLatin(lrow.name) : lrow.name;
      const nb = splitName(bg);
      const ne = splitName(en);
      core.first_name_bg = nb.first || null;
      core.middle_name_bg = nb.middle;
      core.last_name_bg = nb.last || null;
      core.first_name_en = ne.first || null;
      core.middle_name_en = ne.middle;
      core.last_name_en = ne.last || null;
    }
    const restricted: Record<string, unknown> = { ledger_import: lrow.ledger, degree_dates: [] };
    if (fields.lodge) restricted.sponsor_lodge = fields.lodge;
    if (fields.orient) restricted.sponsor_lodge_town = fields.orient;
    people.push({
      importKey: key,
      demId: null,
      line: lrow.row,
      origin: 'ledger',
      core,
      restricted,
      extraColumns: {},
      ledger: lrow.ledger,
      payload: undefined as unknown as PersonPayload,
    });
    createdFromLedger.push(lrow);
  }

  // The member type and the suggested wave follow the merged birth date.
  for (const p of people) {
    const birth = typeof p.core.birth_date === 'string' ? p.core.birth_date : null;
    p.core.member_type = deriveMemberType(
      (p.core.advisor_status as string | null) ?? null,
      (p.core.di_status as string | null) ?? null,
      birth,
      now,
    );
    p.core.rollout_wave = suggestedWave(p.core.member_type as string, p.core.positions);
  }

  // ---- Overrides: set -------------------------------------------------------------------
  const byKey = new Map(people.map((p) => [p.importKey, p]));
  const unusedSet: string[] = [];
  for (const [id, fields] of Object.entries(overrides.set)) {
    const person = byKey.get(id);
    if (!person) {
      unusedSet.push(id);
      continue;
    }
    const ordered = Object.entries(fields).sort(([a], [b]) =>
      a === 'wave' ? 1 : b === 'wave' ? -1 : 0,
    );
    for (const [field, value] of ordered) {
      const where = `set.${id}.${field}`;
      if (field === 'wave') {
        if (value !== 1 && value !== 2 && value !== 3)
          createProblems.push(`${where} must be 1, 2 or 3`);
        else person.core.rollout_wave = value;
      } else if (field === 'member_type') {
        if (typeof value !== 'string' || !(MEMBER_TYPES as readonly string[]).includes(value)) {
          createProblems.push(`${where} must be active, senior or advisor`);
        } else {
          person.core.member_type = value;
          person.core.rollout_wave = suggestedWave(value, person.core.positions);
        }
      } else if (field === 'chapter_code') {
        if (typeof value !== 'string' || !chapterCodes.codes[value]) {
          createProblems.push(`${where} does not resolve`);
        } else person.core.chapter_code = value;
      } else if (field === 'birth_date' || field === 'majority_on') {
        const iso = typeof value === 'string' ? normalizeRegistryDate(value) : null;
        if (!iso) createProblems.push(`${where} is not a date`);
        else {
          person.core[field] = iso;
          // The owner settled the date: nothing is left to confirm.
          if (field === 'birth_date') delete person.core.needs_birth_date_confirm;
        }
      } else if (SET_RESTRICTED.has(field)) {
        person.restricted[field] = value;
      } else if (SET_CORE.has(field)) {
        person.core[field] = value;
      }
    }
  }
  for (const p of people) {
    if (p.origin === 'ledger' && !p.core.chapter_code) {
      // No chapter: imported with a flag; the person picks one at the first sign-in.
      p.core.needs_chapter = true;
    }
    const kind = chapterCodes.codes[String(p.core.chapter_code ?? '')]?.kind;
    if (kind === 'at_large' && p.core.member_type !== 'advisor') {
      createProblems.push(
        `${p.importKey}: only advisors can be at large (overrides set.${p.importKey}.chapter_code or member_type)`,
      );
    }
    if (p.origin === 'ledger' && (!p.core.first_name_en || !p.core.last_name_en)) {
      createProblems.push(
        `${p.importKey}: a person created from the ledger needs a name (overrides set)`,
      );
    }
  }
  if (createProblems.length > 0)
    throw new ImportAbort('The overrides cannot be applied', createProblems);

  for (const p of people) {
    const body = {
      core: p.core,
      restricted: p.restricted,
      extraColumns: p.extraColumns,
      ledger: p.ledger,
    };
    p.payload = { ...body, sourceHash: sourceHash(body) } as PersonPayload;
  }
  return {
    people,
    discrepancies,
    unmatched,
    ambiguous,
    noIdUnresolved,
    noId,
    createdFromLedger,
    excludedIds,
    dateIssues,
    unclearPhones,
    chapterSources,
    dualChapterCount,
    statuses: [...statuses].sort(),
    unusedSet: unusedSet.sort(),
  };
}

function applyLedger(
  person: MergedPerson,
  lrow: LedgerRow,
  codes: ChapterCodes,
  discrepancies: Discrepancy[],
): void {
  const fields = lrow.ledger.fields;
  const demId = person.demId ?? person.importKey;
  const core = person.core;
  person.ledger = lrow.ledger;
  core.ledger_matched = true;
  person.restricted.ledger_import = lrow.ledger;

  const same = (kind: string, a: string, b: string) => comparable(kind, a) === comparable(kind, b);
  const fill = (
    field: 'birth_date' | 'email' | 'phone',
    kind: string,
    ledgerValue: string | undefined,
  ) => {
    if (!ledgerValue) return;
    const current = core[field];
    if (typeof current !== 'string' || current === '') {
      core[field] = field === 'email' ? ledgerValue.toLowerCase() : ledgerValue;
    } else if (!same(kind, current, ledgerValue)) {
      discrepancies.push({ demId, field, csvValue: current, ledgerValue });
      // The person confirms or corrects the date at the first sign-in.
      if (field === 'birth_date') core.needs_birth_date_confirm = true;
    }
  };
  fill('birth_date', 'birthDate', fields.birthDate);
  fill('email', 'email', fields.email);
  fill('phone', 'phone', fields.phone);

  const ledgerCode = chapterCodeByCity(fields.city, codes);
  if (fields.city !== '' && ledgerCode !== core.chapter_code) {
    discrepancies.push({
      demId,
      field: 'chapter',
      csvValue: String(core.chapter_code ?? ''),
      ledgerValue: fields.city,
    });
  }
  if (fields.lodge) person.restricted.sponsor_lodge = fields.lodge;
  if (fields.orient) person.restricted.sponsor_lodge_town = fields.orient;
}

/** Candidates for a ledger name among the CSV people by exact transliteration: suggestions only. */
export function suggestCandidates(
  ledgerRows: LedgerRow[],
  people: MergedPerson[],
): { row: number; demIds: string[] }[] {
  const index = new Map<string, string[]>();
  for (const p of people) {
    if (!p.demId) continue;
    const key = nameKey(
      `${String(p.core.first_name_en ?? '')} ${String(p.core.last_name_en ?? '')}`,
    );
    index.set(key, [...(index.get(key) ?? []), p.demId]);
  }
  const out: { row: number; demIds: string[] }[] = [];
  for (const lrow of ledgerRows) {
    if (!lrow.name) continue;
    const ids = index.get(nameKey(stripMiddle(lrow.name)));
    if (ids) out.push({ row: lrow.row, demIds: ids });
  }
  return out;
}

/** Drops a middle name so "First Middle Last" compares with "First Last". */
function stripMiddle(name: string): string {
  const parts = name.trim().split(/\s+/);
  return parts.length > 2 ? `${parts[0]} ${parts[parts.length - 1]}` : name;
}
