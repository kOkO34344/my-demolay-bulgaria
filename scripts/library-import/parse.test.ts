import { describe, expect, it } from 'vitest';

import {
  fileTypeOf,
  hasBlockedFolder,
  ImportAbort,
  isSafeRelative,
  objectPath,
  parseManifest,
  resourceIdFor,
} from './parse.ts';

const HEADER =
  'import_key,file,title_bg,title_en,description_bg,description_en,category,language,visibility,version';
const line = (over: Partial<Record<string, string>> = {}) => {
  const v = {
    import_key: 'k1',
    file: 'forms/one.pdf',
    title_bg: 'Заглавие',
    title_en: 'Title',
    description_bg: '',
    description_en: '',
    category: 'forms',
    language: '',
    visibility: '',
    version: '',
    ...over,
  };
  return Object.values(v).join(',');
};
const csv = (...lines: string[]) => [HEADER, ...lines].join('\n');

describe('parseManifest', () => {
  it('accepts a row and fills the defaults', () => {
    const r = parseManifest(csv(line()), 'csv');
    expect(r.problems).toEqual([]);
    expect(r.rows[0]).toMatchObject({
      importKey: 'k1',
      fileType: 'pdf',
      fileName: 'one.pdf',
      language: 'both',
      visibility: 'all_members',
      version: '1.0',
    });
  });

  it('derives the language from the titles and honours an explicit one', () => {
    const r = parseManifest(
      csv(
        line({ import_key: 'a', title_en: '' }),
        line({ import_key: 'b', title_bg: '' }),
        line({ import_key: 'c', language: 'en' }),
      ),
      'csv',
    );
    expect(r.rows.map((x) => x.language)).toEqual(['bg', 'en', 'en']);
  });

  it('reports problems by row and field, never a value', () => {
    const r = parseManifest(
      csv(
        line({ import_key: '' }),
        line({ import_key: 'dup' }),
        line({ import_key: 'dup' }),
        line({ import_key: 'x', category: 'secret' }),
        line({ import_key: 'y', visibility: 'public' }),
        line({ import_key: 'z', version: 'v1' }),
        line({ import_key: 'w', file: 'a/b.exe' }),
        line({ import_key: 'v', title_bg: '', title_en: '' }),
        line({ import_key: 'u', title_en: 'x'.repeat(161) }),
        line({ import_key: 't', category: 'rituals', file: 'r/a.docx' }),
      ),
      'csv',
    );
    expect(r.problems.map((p) => `${p.row}:${p.code}:${p.field}`)).toEqual([
      '1:missing:import_key',
      '3:duplicate:import_key',
      '4:unknown_value:category',
      '5:unknown_value:visibility',
      '6:invalid_format:version',
      '7:unsupported_file_type:file',
      '8:missing:title_bg',
      '9:too_long:title_en',
      '10:ritual_not_pdf:file',
    ]);
    expect(r.rows.map((x) => x.importKey)).toEqual(['dup']);
  });

  it('refuses missing and unknown columns', () => {
    expect(() => parseManifest('import_key,file\nk,f.pdf', 'csv')).toThrow(ImportAbort);
    expect(() => parseManifest(`${HEADER},extra\n`, 'csv')).toThrow(/Unknown columns/);
  });

  it('reads JSON as an array or { resources }', () => {
    const item = {
      import_key: 'j1',
      file: 'a.pdf',
      title_bg: 'А',
      title_en: 'A',
      category: 'forms',
    };
    expect(parseManifest(JSON.stringify([item]), 'json').rows).toHaveLength(1);
    expect(parseManifest(JSON.stringify({ resources: [item] }), 'json').rows).toHaveLength(1);
    expect(() => parseManifest('{"x":1}', 'json')).toThrow(ImportAbort);
    expect(() => parseManifest('not json', 'json')).toThrow(ImportAbort);
  });

  it('flags a restricted folder in a listed path at parse time', () => {
    const r = parseManifest(csv(line({ file: '4-ritual-restricted/one.pdf' })), 'csv');
    expect(r.rows).toEqual([]);
    expect(r.problems).toEqual([{ row: 1, code: 'restricted_folder', field: 'file' }]);
  });
});

describe('hasBlockedFolder', () => {
  it.each([
    '4-ritual-restricted/a.pdf',
    '4-Ritual-Restricted/a.pdf',
    'x/5-PERSONAL-DATA/y/a.pdf',
    'x\\4-ritual-restricted\\a.pdf',
    '/abs/path/5-personal-data',
    'ok/4-ritual-restricted',
  ])('blocks %s', (p) => expect(hasBlockedFolder(p)).toBe(true));

  it.each(['forms/a.pdf', '4-ritual/a.pdf', 'x/personal-data/a.pdf', '5-personal-data-2/a.pdf'])(
    'allows %s',
    (p) => expect(hasBlockedFolder(p)).toBe(false),
  );
});

describe('helpers', () => {
  it('knows the safe relative paths', () => {
    expect(isSafeRelative('a/b.pdf')).toBe(true);
    for (const bad of ['', '/a.pdf', '../a.pdf', 'a/../b.pdf', 'C:\\a.pdf', 'a//b.pdf'])
      expect(isSafeRelative(bad)).toBe(false);
  });

  it('maps extensions to the database file types', () => {
    expect(fileTypeOf('A.PDF')).toBe('pdf');
    expect(fileTypeOf('a.jpeg')).toBe('jpg');
    expect(fileTypeOf('a.docx')).toBe('docx');
    expect(fileTypeOf('a.doc')).toBeNull();
  });

  it('gives a stable id and a path in the national shape', () => {
    const id = resourceIdFor('k1');
    expect(id).toBe(resourceIdFor('k1'));
    expect(id).not.toBe(resourceIdFor('k2'));
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(objectPath(id, 'ab'.repeat(32), 'pdf')).toBe(`national/${id}/${'ab'.repeat(8)}.pdf`);
  });
});
