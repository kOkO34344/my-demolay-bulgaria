import { createHash } from 'node:crypto';

import { parseCsv } from '../../apps/member/src/domain/rules/csvRead.ts';
import {
  CATEGORIES,
  COLUMNS,
  type EventPayload,
  type ParseResult,
  type PastEventRow,
  type PhotoRef,
  type Problem,
} from './types.ts';

export class ImportAbort extends Error {
  readonly details: string[];
  constructor(message: string, details: string[] = []) {
    super(message);
    this.name = 'ImportAbort';
    this.details = details;
  }
}

export const LIMITS = { title: 160, summary: 300, location: 200, city: 300 } as const;

const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const SKIPPED_EXTENSIONS = new Set(['.pdf']);

/** Fixed namespace: the same import key always gives the same event id, so photo paths are known before the upload. */
const NAMESPACE = '6f0c9a52-3b5e-4d7a-9e11-5a1d0c2b7e84';

/** UUID version 5 of a name under the namespace (RFC 4122, SHA-1). */
export function uuidV5(name: string, namespace = NAMESPACE): string {
  const ns = Buffer.from(namespace.replaceAll('-', ''), 'hex');
  const hash = createHash('sha1').update(ns).update(name, 'utf8').digest();
  const bytes = Buffer.from(hash.subarray(0, 16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x50;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function eventIdFor(importKey: string): string {
  return uuidV5(importKey);
}

/** A real calendar date in YYYY-MM-DD. */
export function isRealDate(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

function extensionOf(file: string): string {
  const i = file.lastIndexOf('.');
  return i < 0 ? '' : file.slice(i).toLowerCase();
}

/** A relative path with no parent segments and no drive or root. */
export function isSafeRelative(file: string): boolean {
  if (file === '' || file.startsWith('/') || file.startsWith('\\') || /^[A-Za-z]:/.test(file))
    return false;
  return !file.split(/[\\/]/).some((part) => part === '..' || part === '');
}

function parsePhotos(cell: string, row: number, problems: Problem[]): PhotoRef[] {
  const out: PhotoRef[] = [];
  for (const raw of cell.split(';')) {
    const source = raw.trim();
    if (source === '') continue;
    if (!isSafeRelative(source)) {
      problems.push({ row, code: 'unsafe_photo_path', field: 'photos' });
      continue;
    }
    const ext = extensionOf(source);
    if (IMAGE_EXTENSIONS.has(ext)) out.push({ source, kind: 'image' });
    else if (SKIPPED_EXTENSIONS.has(ext)) out.push({ source, kind: 'skipped' });
    else problems.push({ row, code: 'unsupported_photo_type', field: 'photos' });
  }
  return out;
}

export interface ChapterCodeBook {
  codes: Record<string, unknown>;
}

/** Reads and validates the CSV text. No network, no file access. */
export function parseEvents(text: string, chapterCodes: ChapterCodeBook): ParseResult {
  const records = parseCsv(text.replace(/^\uFEFF/, ''));
  const header = records[0];
  if (!header) throw new ImportAbort('The CSV is empty');
  const names = header.fields.map((f) => f.trim());
  const missing = COLUMNS.filter((c) => !names.includes(c));
  if (missing.length > 0) throw new ImportAbort('Columns are missing from the CSV', missing);
  const index = new Map(names.map((n, i) => [n, i]));

  const rows: PastEventRow[] = [];
  const problems: Problem[] = [];
  const seen = new Set<string>();
  const data = records.slice(1);
  data.forEach((record, i) => {
    const row = i + 1;
    const cell = (name: string): string => (record.fields[index.get(name) ?? -1] ?? '').trim();
    const before = problems.length;
    const bad = (code: string, field: string) => problems.push({ row, code, field });

    const importKey = cell('import_key');
    if (importKey === '') bad('missing', 'import_key');
    else if (importKey.length > 200) bad('too_long', 'import_key');
    else if (seen.has(importKey)) bad('duplicate', 'import_key');
    seen.add(importKey);

    const titleBg = cell('title_bg');
    if (titleBg === '') bad('missing', 'title_bg');
    else if (titleBg.length > LIMITS.title) bad('too_long', 'title_bg');
    const restricted = cell('restricted').toLowerCase();
    if (restricted !== '' && restricted !== 'yes') bad('invalid', 'restricted');
    const summaryEn = restricted === 'yes' ? '' : cell('summary_en');
    if (summaryEn.length > LIMITS.summary) bad('too_long', 'summary_en');
    const locationBg = cell('location_bg');
    if (locationBg.length > LIMITS.location) bad('too_long', 'location_bg');
    const cityBg = cell('city_bg');
    if (cityBg.length > LIMITS.city) bad('too_long', 'city_bg');

    const startsOn = cell('starts_on');
    if (!isRealDate(startsOn)) bad('invalid_date', 'starts_on');
    const endsOn = cell('ends_on');
    if (endsOn !== '' && !isRealDate(endsOn)) bad('invalid_date', 'ends_on');
    else if (endsOn !== '' && isRealDate(startsOn) && endsOn < startsOn)
      bad('ends_before_start', 'ends_on');
    const startTime = cell('start_time');
    if (startTime !== '' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime))
      bad('invalid_time', 'start_time');
    const assumed = cell('date_assumed');
    if (assumed !== '' && assumed !== 'month') bad('invalid', 'date_assumed');

    const scope = cell('scope');
    if (scope !== 'national' && scope !== 'chapter') bad('invalid', 'scope');
    const chapterCode = cell('chapter_code');
    if (scope === 'national' && chapterCode !== '') bad('national_with_chapter', 'chapter_code');
    if (scope === 'chapter') {
      if (chapterCode === '') bad('missing', 'chapter_code');
      else if (!Object.hasOwn(chapterCodes.codes, chapterCode))
        bad('unknown_chapter_code', 'chapter_code');
    }
    const category = cell('category');
    if (!(CATEGORIES as readonly string[]).includes(category)) bad('invalid', 'category');

    const photos = parsePhotos(cell('photos'), row, problems);
    // `restricted` means participants only: a gallery would show the event's people to every reader of the event.
    if (restricted === 'yes' && cell('photos') !== '') bad('restricted_with_photos', 'photos');
    if (problems.length > before) return;
    rows.push({
      row,
      importKey,
      titleBg,
      summaryEn,
      startsOn,
      startTime,
      endsOn,
      datePrecision: assumed === 'month' ? 'month' : 'exact',
      scope: scope as 'national' | 'chapter',
      chapterCode,
      category: category as PastEventRow['category'],
      locationBg,
      cityBg,
      photos,
      restricted: restricted === 'yes',
      sourceKind: cell('source_kind'),
    });
  });
  return { rows, problems, total: data.length };
}

/** The `service_event_import` entry of a row; `photoPaths` are the stored paths of its images, in order. */
export function toPayload(row: PastEventRow, id: string, photoPaths: string[]): EventPayload {
  return {
    id,
    importKey: row.importKey,
    scope: row.scope,
    ...(row.scope === 'chapter' ? { chapterCode: row.chapterCode } : {}),
    category: row.category,
    titleBg: row.titleBg,
    summaryEn: row.summaryEn,
    startsOn: row.startsOn,
    startTime: row.startTime,
    endsOn: row.endsOn,
    datePrecision: row.datePrecision,
    locationBg: row.locationBg,
    cityBg: row.cityBg,
    restricted: row.restricted,
    photos: photoPaths.map((path, i) => ({ path, position: i + 1 })),
  };
}

/** Deterministic storage path of the nth (1-based) image of an event. */
export function photoPath(eventId: string, position: number): string {
  return `events/${eventId}/${position}.jpg`;
}
