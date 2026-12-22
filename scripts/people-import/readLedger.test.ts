import { describe, expect, it } from 'vitest';

import { parseAmountMinor, parseLedgerDate, readLedger } from './readLedger.ts';
import { ImportAbort } from './readCsv.ts';
import { baseColumns, columns, fixtureText } from './testSupport.ts';

describe('parseAmountMinor', () => {
  it.each([
    ['12', 1200],
    ['12,5', 1250],
    ['12,50', 1250],
    ['12.50', 1250],
    ['1 200,00', 120000],
    ['1,200.50', 120050],
    ['1.200,50', 120050],
    ['1.200', 120000],
    ['-5,00', -500],
    ['0', 0],
  ])('%s is %s minor units', (text, minor) => {
    expect(parseAmountMinor(text)).toBe(minor);
  });

  it.each(['', '  ', 'abc', '12,345,6', '1,2,3x', '12,500,5'])(
    '%j is unreadable or empty',
    (text) => {
      expect(parseAmountMinor(text)).toBeNull();
    },
  );
});

describe('parseLedgerDate', () => {
  it('reads Excel serials, ISO and day-first dates', () => {
    expect(parseLedgerDate('38127')).toBe('2004-05-20');
    expect(parseLedgerDate('2004-05-20')).toBe('2004-05-20');
    expect(parseLedgerDate('20.05.2004')).toBe('2004-05-20');
    expect(parseLedgerDate('20/05/2004')).toBe('2004-05-20');
  });
  it('returns null for an unreadable value', () => {
    expect(parseLedgerDate('soon')).toBeNull();
    expect(parseLedgerDate('900000')).toBeNull();
    expect(parseLedgerDate('')).toBeNull();
  });
});

describe('readLedger', () => {
  const result = readLedger(fixtureText('ledger.csv'), columns);

  it('reads ten rows and five year blocks by position', () => {
    expect(result.years).toEqual(['2022', '2023', '2024', '2025', '2026']);
    expect(result.rows).toHaveLength(10);
    expect(result.rows[0]?.row).toBe(3);
  });

  it('takes the latest block with a value and lists block differences', () => {
    const first = result.rows[0];
    expect(first?.demId).toBe('990001');
    expect(first?.ledger.fields.email).toBe('alex.testov@example.test');
    expect(first?.blockDifferences.map((d) => d.field)).toEqual(['email (ledger 2022 vs 2026)']);
  });

  it('parses dates (serial too) and amounts without floats, keeping the raw text', () => {
    const row = result.rows[2];
    expect(row?.ledger.fields.birthDate).toBe('2004-05-20');
    expect(row?.ledger.fields.requestedOn).toBe('2018-01-10');
    const y2026 = row?.ledger.years['2026'];
    expect(y2026?.months['01']).toBe(500);
    expect(y2026?.months['07']).toBeNull();
    expect(y2026?.raw.months['01']).toBe('5,00');
    expect(result.rows[0]?.ledger.oldDebtMinor).toBe(1050);
    expect(result.rows[0]?.ledger.oldDebtRaw).toBe('10,50');
    expect(row?.ledger.years['2022']?.admission).toBe(5000);
  });

  it('marks the shape LedgerImportV1 and keeps the office only in ledger_import fields', () => {
    const row = result.rows[2];
    expect(row?.ledger.version).toBe(1);
    expect(row?.ledger.sheet).toBe('DM26');
    expect(row?.ledger.fields.office).toBe('Master Councilor');
    expect(row?.ledger.key.demId).toBe('990004');
  });

  it('keeps rows without a DeM ID with a null id', () => {
    expect(result.rows.filter((r) => r.demId === null)).toHaveLength(3);
  });

  it('aborts on a block with another header sequence, printing header names only', () => {
    // The shipped default has no name column, so the fixture's blocks differ from it.
    try {
      readLedger(fixtureText('ledger.csv'), baseColumns);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ImportAbort);
      expect((error as ImportAbort).details).toHaveLength(5);
      expect((error as ImportAbort).details.join()).not.toContain('990001');
    }
  });

  it('reports an unreadable date by line and column, never the value', () => {
    const text = fixtureText('ledger.csv').replace('15.03.2002', 'garbage-date');
    const r = readLedger(text, columns);
    expect(r.issues).toEqual([{ line: 3, column: 'Дата на раждане', problem: 'unreadable date' }]);
    expect(JSON.stringify(r.issues)).not.toContain('garbage');
  });

  it('reports an unreadable amount by line and column', () => {
    const text = fixtureText('ledger.csv').replace('10,50', 'ten');
    const r = readLedger(text, columns);
    expect(r.unreadableAmounts).toBe(1);
    expect(r.issues[0]).toMatchObject({ line: 3, column: 'Стари здължения' });
  });
});
