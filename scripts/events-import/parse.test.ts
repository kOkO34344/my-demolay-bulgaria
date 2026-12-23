import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  eventIdFor,
  ImportAbort,
  isRealDate,
  isSafeRelative,
  parseEvents,
  photoPath,
  toPayload,
  uuidV5,
} from './parse.ts';
import { COLUMNS } from './types.ts';

const book = { codes: { '066033': {}, '066036': {} } };
const FIXTURE = readFileSync(path.join(import.meta.dirname, 'fixtures/past-events.csv'), 'utf8');
const HEADER = COLUMNS.join(',');

/** One CSV row from named cells; the rest are empty. */
function csv(...rows: Array<Partial<Record<(typeof COLUMNS)[number], string>>>): string {
  return [HEADER, ...rows.map((r) => COLUMNS.map((c) => r[c] ?? '').join(','))].join('\n');
}
const ok = {
  import_key: 'k1',
  title_bg: 'Заглавие',
  starts_on: '2022-05-05',
  scope: 'national',
  category: 'social',
} as const;

describe('parseEvents on the fictional fixture', () => {
  const result = parseEvents(FIXTURE, book);

  it('reads every row without a problem', () => {
    expect(result.total).toBe(5);
    expect(result.problems).toEqual([]);
    expect(result.rows).toHaveLength(5);
  });

  it('sets precision, scope, restriction and photo kinds', () => {
    const [one, two, three, four, five] = result.rows;
    expect(one?.datePrecision).toBe('exact');
    expect(one?.photos.map((p) => p.kind)).toEqual(['image', 'image']);
    expect(two?.photos.map((p) => p.kind)).toEqual(['image', 'skipped']);
    expect(three?.datePrecision).toBe('month');
    expect(three?.chapterCode).toBe('066033');
    expect(four?.restricted).toBe(true);
    expect(four?.summaryEn).toBe('');
    expect(five?.titleBg).toBe('Измислено събитие, със запетая');
    expect(five?.summaryEn).toBe('Quoted, with a comma.');
  });
});

describe('parseEvents problems', () => {
  const problemsOf = (text: string) => parseEvents(text, book).problems;

  it('aborts when a column is missing', () => {
    expect(() => parseEvents('import_key,title_bg\nk,t', book)).toThrow(ImportAbort);
  });

  it('reports row and field, never the value', () => {
    const problems = problemsOf(
      csv({ ...ok, starts_on: '2022-02-31' }, { ...ok, import_key: 'k2', category: 'party' }),
    );
    expect(problems).toEqual([
      { row: 1, code: 'invalid_date', field: 'starts_on' },
      { row: 2, code: 'invalid', field: 'category' },
    ]);
  });

  it('refuses photos on a restricted row and keeps a restricted row without photos', () => {
    expect(problemsOf(csv({ ...ok, restricted: 'yes', photos: 'a/b.jpg' }))).toEqual([
      { row: 1, code: 'restricted_with_photos', field: 'photos' },
    ]);
    expect(problemsOf(csv({ ...ok, restricted: 'yes', photos: '' }))).toEqual([]);
    expect(problemsOf(csv({ ...ok, restricted: '', photos: 'a/b.jpg' }))).toEqual([]);
  });

  it('checks the dates, the time and the end', () => {
    expect(problemsOf(csv({ ...ok, ends_on: '2022-05-04' }))).toEqual([
      { row: 1, code: 'ends_before_start', field: 'ends_on' },
    ]);
    expect(problemsOf(csv({ ...ok, start_time: '25:00' }))).toEqual([
      { row: 1, code: 'invalid_time', field: 'start_time' },
    ]);
    expect(problemsOf(csv({ ...ok, date_assumed: 'year' }))).toEqual([
      { row: 1, code: 'invalid', field: 'date_assumed' },
    ]);
  });

  it('checks scope and chapter code together', () => {
    expect(problemsOf(csv({ ...ok, chapter_code: '066033' }))[0]?.code).toBe(
      'national_with_chapter',
    );
    expect(problemsOf(csv({ ...ok, scope: 'chapter' }))[0]?.code).toBe('missing');
    expect(problemsOf(csv({ ...ok, scope: 'chapter', chapter_code: '000000' }))[0]?.code).toBe(
      'unknown_chapter_code',
    );
  });

  it('checks lengths, duplicates and photo paths', () => {
    expect(problemsOf(csv({ ...ok, title_bg: 'я'.repeat(161) }))[0]?.code).toBe('too_long');
    expect(problemsOf(csv({ ...ok, summary_en: 'x'.repeat(301) }))[0]?.field).toBe('summary_en');
    expect(problemsOf(csv(ok, ok))).toEqual([{ row: 2, code: 'duplicate', field: 'import_key' }]);
    expect(problemsOf(csv({ ...ok, photos: '../secret.jpg' }))[0]?.code).toBe('unsafe_photo_path');
    expect(problemsOf(csv({ ...ok, photos: 'a/b.gif' }))[0]?.code).toBe('unsupported_photo_type');
  });

  it('keeps the valid rows when another row has a problem', () => {
    const result = parseEvents(csv(ok, { ...ok, import_key: 'k2', title_bg: '' }), book);
    expect(result.rows).toHaveLength(1);
    expect(result.problems).toHaveLength(1);
  });
});

describe('helpers', () => {
  it('computes RFC 4122 version 5 ids', () => {
    expect(uuidV5('www.example.com', '6ba7b810-9dad-11d1-80b4-00c04fd430c8')).toBe(
      '2ed6657d-e927-568b-95e1-2665a8aea6a2',
    );
    expect(eventIdFor('fx-001')).toBe(eventIdFor('fx-001'));
    expect(eventIdFor('fx-001')).not.toBe(eventIdFor('fx-002'));
  });

  it('validates real dates and safe paths', () => {
    expect(isRealDate('2024-02-29')).toBe(true);
    expect(isRealDate('2023-02-29')).toBe(false);
    expect(isSafeRelative('a/b.jpg')).toBe(true);
    for (const bad of ['', '/a.jpg', '../a.jpg', 'a/../b.jpg', 'C:\\a.jpg', 'a//b.jpg'])
      expect(isSafeRelative(bad)).toBe(false);
  });

  it('builds the payload with fixed photo paths', () => {
    const row = parseEvents(csv({ ...ok, scope: 'chapter', chapter_code: '066033' }), book).rows[0];
    const id = eventIdFor('k1');
    const payload = toPayload(row!, id, [photoPath(id, 1), photoPath(id, 2)]);
    expect(payload.chapterCode).toBe('066033');
    expect(payload.photos).toEqual([
      { path: `events/${id}/1.jpg`, position: 1 },
      { path: `events/${id}/2.jpg`, position: 2 },
    ]);
    // service_event_import sets events.image_path from the photo at the lowest position: the first one.
    expect(payload.photos[0]).toEqual({ path: photoPath(id, 1), position: 1 });
    expect('chapterCode' in toPayload(parseEvents(csv(ok), book).rows[0]!, id, [])).toBe(false);
  });
});
