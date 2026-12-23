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
    ['999.9999999999999', 100000],
    ['99.99999999999999', 10000],
    ['999.99999999999999', 100000],
    ['9.999999999999999', 1000],
    ['-9.9999999999999999', -1000],
    ['12,5000000000001', 1250],
    ['1200.0000000000002', 120000],
  ])('%s is %s minor units', (text, minor) => {
    expect(parseAmountMinor(text)).toBe(minor);
  });

  it('rounds float noise only within 0.000001 of a whole number of cents', () => {
    // 0.0000009 cents off (rounds down), exactly 0.000001 off (accepted), just over (unreadable)
    expect(parseAmountMinor('12.340000009')).toBe(1234);
    expect(parseAmountMinor('12.340000010')).toBe(1234);
    expect(parseAmountMinor('12.340000011')).toBeNull();
    // round up side: 12.349999990 is 0.000001 cents below 1235, 12.349999989 is just over
    expect(parseAmountMinor('12.349999990')).toBe(1235);
    expect(parseAmountMinor('12.349999989')).toBeNull();
    expect(parseAmountMinor('-12.349999990')).toBe(-1235);
    // a half cent, and ordinary three or more decimals that are not noise
    expect(parseAmountMinor('12.3450')).toBeNull();
    expect(parseAmountMinor('12.3456')).toBeNull();
    expect(parseAmountMinor('0.00000001')).toBe(0);
    expect(parseAmountMinor('0.000000011')).toBeNull();
    expect(parseAmountMinor('0.00001')).toBeNull();
    expect(parseAmountMinor('0.0001')).toBeNull();
    expect(parseAmountMinor('0.0011')).toBeNull();
  });

  it('rounds a computed value with ten or more decimals half up to cents', () => {
    // leva converted to euro by a formula: 30 / 1.95583, 350 / 1.95583, 180 / 1.95583
    expect(parseAmountMinor('15.338756435886555')).toBe(1534);
    expect(parseAmountMinor('178.95215841867648')).toBe(17895);
    expect(parseAmountMinor('92.03253861531934')).toBe(9203);
    expect(parseAmountMinor('12.3450000000')).toBe(1235);
    expect(parseAmountMinor('-46.01626930765966')).toBe(-4602);
  });

  it('keeps three decimals as a thousands group', () => {
    expect(parseAmountMinor('12.345')).toBe(1234500);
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

  it('reads the real 87-column layout: identity once, five year blocks of 14 payment columns', () => {
    expect(result.years).toEqual(['2022', '2023', '2024', '2025', '2026']);
    expect(result.rows).toHaveLength(10);
    expect(result.rows[0]?.row).toBe(3);
    expect(Object.keys(result.rows[0]?.ledger.years ?? {})).toEqual(result.years);
  });

  it('reads the identity columns once', () => {
    const first = result.rows[0];
    expect(first?.demId).toBe('990001');
    expect(first?.ledger.fields.email).toBe('alex.testov@example.test');
    expect(first?.ledger.fields.city).toBe('София');
  });

  it('reads the column headed "Активен член" as the full name, never as a status', () => {
    const first = result.rows[0];
    expect(first?.name).toBe('Алекс Тестов');
    expect(first?.ledger.fields.name).toBe('Алекс Тестов');
    expect(first?.ledger.fields).not.toHaveProperty('active');
  });

  it('gives no name when the config does not name the ledger name column', () => {
    const r = readLedger(fixtureText('ledger.csv'), { ...columns, ledgerNameColumn: null });
    expect(r.rows.every((row) => row.name === null)).toBe(true);
  });

  it('refuses a name column that is not the name header', () => {
    expect(() =>
      readLedger(fixtureText('ledger.csv'), { ...columns, ledgerNameColumn: 'Имейл' }),
    ).toThrow(ImportAbort);
  });

  it('reads a filled 2023 block whose header cells are empty', () => {
    const y2023 = result.rows[0]?.ledger.years['2023'];
    expect(y2023?.months['01']).toBe(1000);
    expect(y2023?.paidMinor).toBe(12000);
    expect(y2023?.dueMinor).toBe(0);
  });

  it('accepts later blocks whose payment cells are all empty and yields no amounts', () => {
    const r = readLedger(fixtureText('ledger-empty-blocks.csv'), columns);
    expect(r.years).toEqual(['2022', '2023', '2024', '2025', '2026']);
    expect(r.rows).toHaveLength(10);
    const y2024 = r.rows[0]?.ledger.years['2024'];
    expect(Object.values(y2024?.months ?? {}).every((v) => v === null)).toBe(true);
    expect(y2024?.paidMinor).toBeNull();
    expect(y2024?.dueMinor).toBeNull();
    expect(r.rows[0]?.ledger.years['2022']?.months['01']).toBe(1000);
    expect(r.unreadableAmounts).toBe(0);
  });

  it('keeps the admission payment, which stands once, on the first year', () => {
    expect(result.rows[0]?.ledger.years['2022']?.admission).toBe(5000);
    expect(result.rows[0]?.ledger.years['2023']?.admission).toBeUndefined();
  });

  it('parses dates (serial too) and amounts without floats, keeping the raw text', () => {
    const row = result.rows[2];
    expect(row?.ledger.fields.birthDate).toBe('2004-05-20');
    expect(row?.ledger.fields.requestedOn).toBe('2018-01-10');
    const y2022 = row?.ledger.years['2022'];
    expect(y2022?.months['01']).toBe(1000);
    expect(y2022?.months['07']).toBeNull();
    expect(y2022?.raw.months['01']).toBe('10');
    expect(result.rows[0]?.ledger.oldDebtMinor).toBe(1050);
    expect(result.rows[0]?.ledger.oldDebtRaw).toBe('10,50');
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

  it('aborts on a genuinely wrong payment header, printing header names only', () => {
    const lines = fixtureText('ledger.csv').split('\n');
    // Row 2 (headers) holds the multi-line `Прием` header, so locate it by content.
    const text = fixtureText('ledger.csv').replace('Платено,Дължимо', 'Платено,Сума');
    expect(text).not.toBe(lines.join('\n'));
    try {
      readLedger(text, columns);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ImportAbort);
      expect((error as ImportAbort).message).toBe(
        'A ledger block does not carry the expected header sequence',
      );
      expect((error as ImportAbort).details).toHaveLength(1);
      expect((error as ImportAbort).details.join()).not.toContain('990001');
    }
  });

  it('aborts when the identity headers are not the expected ones', () => {
    const text = fixtureText('ledger.csv').replace('Обител', 'Град');
    expect(() => readLedger(text, columns)).toThrow(
      'A ledger block does not carry the expected header sequence',
    );
  });

  it('names columns by letter and never prints a header cell', () => {
    const text = fixtureText('ledger.csv').replace('Обител', 'Град');
    try {
      readLedger(text, columns);
      expect.unreachable();
    } catch (error) {
      const details = (error as { details?: string[] }).details ?? [];
      expect(details.length).toBeGreaterThan(0);
      expect(details.join('|')).toMatch(/columns A to /);
      expect(details.join('|')).not.toContain('Град');
      expect(details.join('|')).not.toContain('Дата на раждане');
    }
  });

  it('aborts when the year labels are missing', () => {
    expect(() => readLedger('a,b\nc,d\n', columns)).toThrow('no year block labels');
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
