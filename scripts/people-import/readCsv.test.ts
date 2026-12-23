import { describe, expect, it } from 'vitest';

import { ImportAbort, readCsv } from './readCsv.ts';
import { baseColumns, fixtureText } from './testSupport.ts';

describe('readCsv', () => {
  it('reads the fixture with 76 headers: 73 mapped and three unmapped', () => {
    const result = readCsv(fixtureText('people.csv'), baseColumns);
    expect(result.headerCount).toBe(76);
    expect(result.unmapped).toEqual([
      'Extra Fictional A',
      'Extra Fictional B',
      'Extra Fictional C',
    ]);
    expect(result.missing).toEqual([]);
    expect(result.rows).toHaveLength(12);
    expect(result.warnings[0]).toMatch(/76 headers, 73 expected/);
  });

  it('warns, and does not abort, on a header count other than 73', () => {
    const result = readCsv('DeMolay ID,Last Name\n990001,Testov\n', baseColumns);
    expect(result.warnings).toHaveLength(1);
    expect(result.missing).toHaveLength(71);
  });

  it('matches headers ignoring case, spaces, underscores and hyphens', () => {
    const result = readCsv('demolay_id,LAST-NAME\n990001,Testov\n', baseColumns);
    expect(result.columnOf.map((c) => c?.target)).toEqual(['core.dem_id', 'core.last_name_en']);
  });

  it('aborts on a header that is mapped twice', () => {
    expect(() => readCsv('DeMolay ID,Last Name,last_name\n1,a,b\n', baseColumns)).toThrow(
      /mapped twice/,
    );
  });

  it('aborts on a missing required column, naming the header only', () => {
    try {
      readCsv('DeMolay ID,First Name\n990001,Alex\n', baseColumns);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ImportAbort);
      expect((error as ImportAbort).details).toEqual(['Last Name']);
      expect(JSON.stringify(error)).not.toContain('990001');
    }
  });

  it('reads a semicolon file with a BOM-free header and skips blank rows', () => {
    const result = readCsv('DeMolay ID;Last Name\n\n990001;Testov\n', baseColumns);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.cells['Last Name']).toBe('Testov');
  });

  it('strips a leading apostrophe (an Excel text marker) from every cell, once', () => {
    const text = "DeMolay ID,Last Name,Preferred Phone\n'990001,'Testov,'+359 88 000 0001\n";
    const row = readCsv(text, baseColumns).rows[0];
    expect(row?.cells).toEqual({
      'DeMolay ID': '990001',
      'Last Name': 'Testov',
      'Preferred Phone': '+359 88 000 0001',
    });
    expect(
      readCsv("DeMolay ID,Last Name\n990001,''x\n", baseColumns).rows[0]?.cells['Last Name'],
    ).toBe("'x");
  });
});
