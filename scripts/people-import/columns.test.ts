import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { baseColumns, chapterCodes } from './testSupport.ts';
import { checkColumnsConfig, ImportAbort, normalizeHeader } from './readCsv.ts';

describe('columns.json', () => {
  const columns = baseColumns.csv.columns;

  it('has exactly 73 headers and every row has a target', () => {
    expect(columns).toHaveLength(73);
    expect(baseColumns.csv.expectedCount).toBe(73);
    for (const column of columns) {
      expect(column.target === 'extra' || /^(core|restricted)\.\w+$/.test(column.target)).toBe(
        true,
      );
    }
  });

  it('matches the table of the spec, in file order', () => {
    const spec = readFileSync(
      path.join(import.meta.dirname, '../../docs/milestones/M2d.md'),
      'utf8',
    );
    const rows = [...spec.matchAll(/^\| (\d+) \| `([^`]+)` \| /gm)].map((m) => m[2]);
    expect(columns.map((c) => c.header)).toEqual(rows);
  });

  it('maps no target twice and passes its own check', () => {
    expect(() => checkColumnsConfig(baseColumns)).not.toThrow();
  });

  it('fails on a duplicate mapping', () => {
    const doubled = {
      ...baseColumns,
      csv: {
        ...baseColumns.csv,
        columns: [...columns, { header: 'Another Email', target: 'core.email' }],
      },
    };
    expect(() => checkColumnsConfig(doubled)).toThrow(ImportAbort);
  });

  it('keeps the ledger layout: 17 identity columns, twelve months, paid and due', () => {
    expect(baseColumns.ledger.headers).toHaveLength(17 + 12 + 2);
    expect(baseColumns.ledger.headers[0]).toBe('Дьо Моле №');
    expect(baseColumns.ledger.headers[2]).toBe('Активен член');
    expect(baseColumns.ledgerNameColumn).toBe('Активен член');
  });

  it('ignores case, spaces, underscores and hyphens in headers', () => {
    expect(normalizeHeader('DeMolay_ID')).toBe(normalizeHeader('demolay id'));
    expect(normalizeHeader('Last-Name')).toBe(normalizeHeader('LAST NAME'));
  });
});

describe('chapter-codes.json', () => {
  it('has the eight organisational codes', () => {
    expect(Object.keys(chapterCodes.codes).sort()).toEqual([
      '066000',
      '066033',
      '066036',
      '066037',
      '066038',
      '066039',
      '066998',
      '066999',
    ]);
    expect(chapterCodes.codes['066033']?.city).toBe('София');
    expect(chapterCodes.codes['066000']?.kind).toBe('national_staff');
    expect(chapterCodes.codes['066999']?.kind).toBe('at_large');
  });
});
