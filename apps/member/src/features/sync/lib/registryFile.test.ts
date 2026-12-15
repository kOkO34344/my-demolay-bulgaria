import { describe, expect, it } from 'vitest';

import { parseCsv } from '@/domain/rules/csvRead';

import {
  checkRegistryFile,
  mapHeader,
  mapHeaderName,
  MAX_FILE_BYTES,
  readRegistryFile,
  toRegistryRows,
} from './registryFile';

const HEADER =
  'external_ref,dem_id,first_name,last_name,birth_date,chapter_code,position_code,position_title_en,position_title_bg,member_type,parental_consent_date,registry_status';
const ROW =
  'REG-1,DEM-1,Test,Person,2005-03-04,ch-01,CH_ACTIVE_MEMBER,Active Member,Член,active,,active';

const file = (text: string, name = 'x.csv') => new File([text], name, { type: 'text/csv' });
const rowsOf = (text: string) => toRegistryRows(parseCsv(text));

describe('header mapping', () => {
  it('ignores case, spaces, underscores and hyphens and knows the aliases', () => {
    expect(mapHeaderName('DeM ID')).toBe('dem_id');
    expect(mapHeaderName('DeMolay-ID')).toBe('dem_id');
    expect(mapHeaderName('Date of birth')).toBe('birth_date');
    expect(mapHeaderName('DOB')).toBe('birth_date');
    expect(mapHeaderName('Surname')).toBe('last_name');
    expect(mapHeaderName('FIRST NAME')).toBe('first_name');
    expect(mapHeaderName('Chapter')).toBe('chapter_code');
    expect(mapHeaderName('Position title')).toBe('position_title_en');
    expect(mapHeaderName('Type')).toBe('member_type');
    expect(mapHeaderName('Status')).toBe('registry_status');
    expect(mapHeaderName('Ref')).toBe('external_ref');
    expect(mapHeaderName('shoe size')).toBeNull();
  });

  it('lists unknown columns by header name and refuses contact columns', () => {
    const mapped = mapHeader([...HEADER.split(','), 'shoe_size', 'E-mail', 'Телефон', 'Адрес']);
    expect(mapped.ignored).toEqual(['shoe_size']);
    expect(mapped.contact).toEqual(['E-mail', 'Телефон', 'Адрес']);
    expect(mapped.problems.filter((p) => p.code === 'contactColumn')).toHaveLength(3);
  });

  it('reports a missing required column', () => {
    const mapped = mapHeader(['dem_id', 'first_name']);
    expect(mapped.problems.map((p) => p.column)).toEqual([
      'last_name',
      'birth_date',
      'chapter_code',
    ]);
  });
});

describe('toRegistryRows', () => {
  it('turns valid rows into registry rows (chapter code upper-cased, defaults applied)', () => {
    const { rows, problems } = rowsOf(`${HEADER}\n${ROW}\n`);
    expect(problems).toEqual([]);
    expect(rows).toEqual([
      expect.objectContaining({
        rowNo: 2,
        demId: 'DEM-1',
        chapterCode: 'CH-01',
        birthDate: '2005-03-04',
        memberType: 'active',
        registryStatus: 'active',
        parentalConsentDate: null,
      }),
    ]);
  });

  it('accepts the other date forms and a row_no column', () => {
    const text = 'Row No,DeM ID,First name,Surname,DOB,Chapter\n7,D1,A,B,04.03.2006,ch-02\n';
    const { rows, problems } = rowsOf(text);
    expect(problems).toEqual([]);
    expect(rows[0]).toMatchObject({ rowNo: 7, birthDate: '2006-03-04', chapterCode: 'CH-02' });
  });

  it('reports problems by line and column and never repeats the value', () => {
    const secret = 'Zzyzx-Secret';
    const text = `${HEADER}\nREG-1,DEM-1,Test,Person,${secret},CH-01,,,,active,,active\nREG-2,DEM-2,Test,Person,2005-03-04,CH-01,,,,wizard,,left\n`;
    const { problems, rows } = rowsOf(text);
    expect(rows).toHaveLength(0);
    expect(problems).toEqual([
      { line: 2, column: 'birth_date', code: 'invalidDate' },
      { line: 3, column: 'member_type', code: 'invalidValue' },
    ]);
    expect(JSON.stringify(problems)).not.toContain(secret);
  });

  it('flags missing required values, repeated row numbers and an empty file', () => {
    expect(
      rowsOf(`${HEADER}\nREG-1,,Test,Person,2005-03-04,CH-01,,,,active,,active\n`).problems,
    ).toEqual([{ line: 2, column: 'dem_id', code: 'required' }]);
    const twice =
      'row_no,dem_id,first_name,last_name,birth_date,chapter_code\n1,A,B,C,2005-03-04,CH-01\n1,D,E,F,2005-03-04,CH-01\n';
    expect(rowsOf(twice).problems).toEqual([{ line: 3, column: 'row_no', code: 'duplicateRow' }]);
    expect(rowsOf(`${HEADER}\n`).problems).toEqual([{ line: null, column: null, code: 'empty' }]);
    expect(toRegistryRows([]).problems[0]?.code).toBe('empty');
  });

  it('refuses a file with more than 5000 data rows', () => {
    const body = Array.from({ length: 5001 }, (_, i) => `D${i},A,B,2005-03-04,CH-01`).join('\n');
    const { problems } = rowsOf(`dem_id,first_name,last_name,birth_date,chapter_code\n${body}\n`);
    expect(problems).toEqual([{ line: null, column: null, code: 'tooManyRows' }]);
  });
});

describe('readRegistryFile and checkRegistryFile', () => {
  it('refuses a file over 2 MB without reading it', async () => {
    const big = new File([new Uint8Array(MAX_FILE_BYTES + 1)], 'big.csv');
    expect(await readRegistryFile(big)).toEqual({
      ok: false,
      problem: { line: null, column: null, code: 'tooLarge' },
    });
  });

  it('parses a semicolon-delimited, BOM-prefixed file with CRLF line ends', async () => {
    const text = `\uFEFF${HEADER.replaceAll(',', ';')}\r\n${ROW.replaceAll(',', ';')}\r\n`;
    const checked = await checkRegistryFile(file(text, 'di.csv'));
    expect(checked.problems).toEqual([]);
    expect(checked.rows).toHaveLength(1);
    expect(checked.filename).toBe('di.csv');
    expect(checked.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(checked.chapterCounts).toEqual([{ code: 'CH-01', count: 1 }]);
  });

  it('refuses a contact column and does not turn the file into rows', async () => {
    const checked = await checkRegistryFile(file(`${HEADER},email\n${ROW},a@b.bg\n`));
    expect(checked.contactColumns).toEqual(['email']);
    expect(checked.rows).toEqual([]);
    expect(JSON.stringify(checked.problems)).not.toContain('a@b.bg');
  });

  it('notes unknown columns by header name only', async () => {
    const checked = await checkRegistryFile(file(`${HEADER},shoe\n${ROW},44\n`));
    expect(checked.problems).toEqual([]);
    expect(checked.ignoredColumns).toEqual(['shoe']);
  });
});
