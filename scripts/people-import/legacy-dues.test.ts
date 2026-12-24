import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  chunkRequestId,
  legacyLoadKey,
  deriveLegacyEntries,
  LEGACY_BATCH_SIZE,
  legacyDuesIssues,
  loadLegacyDues,
  summarizeLegacyDues,
  toEuroCents,
  type LegacyDuesEntry,
  type LegacyDuesPerson,
} from './legacy-dues.ts';
import { parseAmountMinor } from './readLedger.ts';
import type { LedgerImportV1, LedgerYear } from './types.ts';

/** Fictional ledger rows only (DeM IDs 990201 to 990299, no names). */
const fixture = JSON.parse(
  readFileSync(path.join(import.meta.dirname, 'fixtures/legacy-dues/ledger-imports.json'), 'utf8'),
) as { people: LegacyDuesPerson[] };
const people = fixture.people;
const person = (key: string): LegacyDuesPerson[] => people.filter((p) => p.personKey === key);
const ACTOR = '00000000-0000-4000-8000-000000000001';
const BATCH = '11111111-1111-4111-8111-111111111111';

/**
 * A fake of `service_dues_import_legacy` with the database's rules: at most 200 rows and none
 * empty, a repeated request id is a replay, rows are unique per (batch, person, year, kind,
 * amount), and an unknown key goes to the unmatched list.
 */
function fakeDatabase(known: string[]) {
  const rows = new Set<string>();
  const requests = new Set<string>();
  const unmatched: { personKey: string; kind: string }[] = [];
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const send = (fn: string, args: Record<string, unknown>): Promise<unknown> => {
    calls.push({ fn, args });
    const batch = args.p_batch as Record<string, unknown>[];
    if (!Array.isArray(batch) || batch.length < 1 || batch.length > 200) {
      return Promise.reject(new Error('PT422'));
    }
    const requestId = String(args.p_request_id);
    if (requests.has(requestId)) {
      return Promise.resolve({ loaded: 0, duplicates: batch.length, unmatched: 0 });
    }
    requests.add(requestId);
    let loaded = 0;
    let duplicates = 0;
    let missing = 0;
    for (const row of batch) {
      const key = String(row.personKey);
      if (!known.includes(key)) {
        unmatched.push({ personKey: key, kind: String(row.kind) });
        missing += 1;
        continue;
      }
      const id = [requestId, key, row.year, row.kind, row.amountMinor].join('|');
      if (rows.has(id)) duplicates += 1;
      else {
        rows.add(id);
        loaded += 1;
      }
    }
    return Promise.resolve({ loaded, duplicates, unmatched: missing });
  };
  return { send, rows, calls, unmatched };
}

function year(due: number | null, paid: number | null, months: (number | null)[] = []): LedgerYear {
  const record: Record<string, number | null> = {};
  for (let m = 1; m <= 12; m += 1) record[String(m).padStart(2, '0')] = months[m - 1] ?? null;
  return {
    months: record,
    paidMinor: paid,
    dueMinor: due,
    raw: { admission: '', months: {}, paid: '', due: '' },
  };
}

function ledgerOf(
  row: number,
  years: Record<string, LedgerYear>,
  oldDebt: number | null = null,
): LedgerImportV1 {
  return {
    version: 1,
    sheet: 'DM26',
    row,
    key: { demId: null },
    fields: { city: 'Тестово' },
    oldDebtMinor: oldDebt,
    oldDebtRaw: '',
    years,
  };
}

describe('deriveLegacyEntries', () => {
  it('a normal person: the opening debt in leva, one payment per year, 2026 in euro', () => {
    expect(deriveLegacyEntries(person('990201'))).toEqual([
      {
        personKey: '990201',
        year: null,
        kind: 'opening',
        amountMinor: 1050,
        currency: 'BGN',
        note: 'DM26 row 3',
      },
      ...[2022, 2023, 2024, 2025].map((y) => ({
        personKey: '990201',
        year: y,
        kind: 'payment',
        amountMinor: 12000,
        currency: 'BGN',
        note: 'DM26 row 3',
      })),
      {
        personKey: '990201',
        year: 2026,
        kind: 'payment',
        amountMinor: 6000,
        currency: 'EUR',
        note: 'DM26 row 3',
      },
    ]);
  });

  it('several years with a due amount, and a zero-due year that gives no entry', () => {
    const entries = deriveLegacyEntries(person('990202'));
    expect(entries.map((e) => [e.kind, e.year, e.amountMinor])).toEqual([
      ['charge', 2022, 6000],
      ['charge', 2023, 12000],
      ['payment', 2022, 6000],
    ]);
    expect(entries.some((e) => e.year === 2024)).toBe(false);
  });

  it('an opening debt only', () => {
    expect(deriveLegacyEntries(person('990203'))).toEqual([
      {
        personKey: '990203',
        year: null,
        kind: 'opening',
        amountMinor: 2500,
        currency: 'BGN',
        note: 'DM26 row 5',
      },
    ]);
  });

  it('a ledger row with no DeM ID is keyed by its import key', () => {
    const entries = deriveLegacyEntries(person('ledger-row-17'));
    expect(entries).toEqual([
      {
        personKey: 'ledger-row-17',
        year: 2026,
        kind: 'charge',
        amountMinor: 4800,
        currency: 'EUR',
        note: 'DM26 row 17',
      },
    ]);
  });

  it('a leva year stays in leva, and the run config can override a year', () => {
    const [opening, ...rest] = deriveLegacyEntries(person('990201'), {
      currencyByYear: { 2025: 'EUR' },
      openingCurrency: 'EUR',
    });
    expect(opening?.currency).toBe('EUR');
    expect(rest.map((e) => [e.year, e.currency])).toEqual([
      [2022, 'BGN'],
      [2023, 'BGN'],
      [2024, 'BGN'],
      [2025, 'EUR'],
      [2026, 'EUR'],
    ]);
  });

  it('lists a year whose months do not add up to Платено, and still loads Платено', () => {
    expect(legacyDuesIssues(person('990204'))).toEqual([
      {
        personKey: '990204',
        year: 2025,
        problem: 'months_differ_from_paid',
        monthsMinor: 10000,
        paidMinor: 12000,
      },
    ]);
    expect(deriveLegacyEntries(person('990204'))).toEqual([
      {
        personKey: '990204',
        year: 2025,
        kind: 'payment',
        amountMinor: 12000,
        currency: 'BGN',
        note: 'DM26 row 6',
      },
    ]);
    // months that add up are not listed
    expect(legacyDuesIssues(person('990201'))).toEqual([]);
  });

  it('a negative amount and a year outside 2022 to 2026 are listed and not loaded', () => {
    expect(deriveLegacyEntries(person('990205'))).toEqual([]);
    expect(legacyDuesIssues(person('990205'))).toEqual(
      expect.arrayContaining([
        { personKey: '990205', year: null, problem: 'negative_amount' },
        { personKey: '990205', year: 2021, problem: 'year_out_of_range' },
      ]),
    );
  });

  it('parses money as "8,50" and "8.50" to the same integer, never a float', () => {
    for (const text of ['8,50', '8.50']) {
      const minor = parseAmountMinor(text);
      expect(minor).toBe(850);
      const entries = deriveLegacyEntries([
        { personKey: '990210', ledger: ledgerOf(10, { 2026: year(minor, minor, [minor]) }) },
      ]);
      expect(entries.map((e) => e.amountMinor)).toEqual([850, 850]);
      for (const e of entries) expect(Number.isSafeInteger(e.amountMinor)).toBe(true);
    }
  });

  it('is pure and gives the same order every run', () => {
    const shuffled = [...people].reverse();
    expect(deriveLegacyEntries(shuffled)).toEqual(deriveLegacyEntries(people));
    expect(JSON.stringify(people)).toBe(JSON.stringify(fixture.people));
  });

  it('never carries a name or a cell value other than the amounts', () => {
    const text = JSON.stringify([deriveLegacyEntries(people), legacyDuesIssues(people)]);
    expect(text).not.toMatch(/Тестово|@|\+359/);
  });
});

describe('toEuroCents', () => {
  it('converts leva at 1.95583, rounded half up, as SQL does', () => {
    expect(toEuroCents(3000, 'BGN')).toBe(1534); // 15.3388 euro
    expect(toEuroCents(6000, 'BGN')).toBe(3068); // 30.6775
    expect(toEuroCents(195583, 'BGN')).toBe(100000);
    expect(toEuroCents(1, 'BGN')).toBe(1);
    expect(toEuroCents(4800, 'EUR')).toBe(4800);
  });

  it('equals the SQL integer formula for every amount up to 100 leva', () => {
    for (let minor = 1; minor <= 10000; minor += 1) {
      const sql = Math.max(1, Math.floor((2 * minor * 100000 + 195583) / (2 * 195583)));
      expect(toEuroCents(minor, 'BGN')).toBe(sql);
    }
  });
});

describe('loadLegacyDues', () => {
  const entries = deriveLegacyEntries(people);
  const known = ['990201', '990202', '990203', '990204', 'ledger-row-17'];

  it('sends the rows with the actor and a request id, and counts an unknown key as unmatched', async () => {
    const db = fakeDatabase(known);
    const lines: string[] = [];
    const result = await loadLegacyDues({
      entries,
      batchId: BATCH,
      actor: ACTOR,
      send: db.send,
      log: (l) => lines.push(l),
    });
    expect(db.calls).toHaveLength(1);
    const [call] = db.calls;
    expect(call?.fn).toBe('service_dues_import_legacy');
    expect(call?.args.p_actor).toBe(ACTOR);
    expect(call?.args.p_request_id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(Object.keys((call?.args.p_batch as object[])[0] ?? {}).sort()).toEqual([
      'amountMinor',
      'currency',
      'kind',
      'note',
      'personKey',
      'year',
    ]);
    expect(result).toEqual({
      sent: entries.length,
      loaded: entries.length - 1,
      duplicates: 0,
      unmatched: 1,
      skipped: 0,
    });
    expect(db.unmatched).toEqual([{ personKey: '990299', kind: 'opening' }]);
    expect(lines.join('\n')).not.toMatch(/Тестово|@/);
  });

  it('a repeated import writes nothing new, although the script gives every run a new id', async () => {
    const db = fakeDatabase(known);
    await loadLegacyDues({ entries, batchId: BATCH, actor: ACTOR, send: db.send, log: () => {} });
    const before = db.rows.size;
    const again = await loadLegacyDues({
      entries: [...entries].reverse(),
      batchId: '22222222-2222-4222-8222-222222222222',
      actor: ACTOR,
      send: db.send,
      log: () => {},
    });
    expect(db.rows.size).toBe(before);
    expect(again.loaded).toBe(0);
    expect(again.duplicates).toBe(entries.length);
    expect(db.calls[1]?.args.p_request_id).toBe(db.calls[0]?.args.p_request_id);
  });

  it('a corrected ledger is a different load, with other request ids', () => {
    const corrected = entries.map((e, i) =>
      i === 0 ? { ...e, amountMinor: e.amountMinor + 1 } : e,
    );
    expect(legacyLoadKey(corrected)).not.toBe(legacyLoadKey(entries));
    expect(legacyLoadKey([...entries].reverse())).toBe(legacyLoadKey(entries));
  });

  it('sends at most 200 rows per call, each call with its own request id', async () => {
    const many: LegacyDuesEntry[] = Array.from({ length: 450 }, (_, i) => ({
      personKey: `9903${String(i % 100).padStart(2, '0')}`,
      year: 2022 + (i % 5),
      kind: i % 2 === 0 ? 'charge' : 'payment',
      amountMinor: 100 + i,
      currency: 'BGN',
      note: 'DM26 row 1',
    }));
    const db = fakeDatabase(many.map((e) => e.personKey));
    const result = await loadLegacyDues({
      entries: many,
      batchId: BATCH,
      actor: ACTOR,
      send: db.send,
      log: () => {},
    });
    expect(db.calls.map((c) => (c.args.p_batch as unknown[]).length)).toEqual([
      LEGACY_BATCH_SIZE,
      LEGACY_BATCH_SIZE,
      50,
    ]);
    expect(new Set(db.calls.map((c) => c.args.p_request_id)).size).toBe(3);
    expect(result).toMatchObject({ sent: 450, loaded: 450, duplicates: 0 });
    expect(chunkRequestId(legacyLoadKey(many), 1)).toBe(db.calls[1]?.args.p_request_id);
    expect(chunkRequestId('another-load', 1)).not.toBe(chunkRequestId(legacyLoadKey(many), 1));
  });

  it('never sends a row the database would refuse, and no empty call', async () => {
    const bad: LegacyDuesEntry[] = [
      {
        personKey: '990201',
        year: 2021,
        kind: 'charge',
        amountMinor: 100,
        currency: 'BGN',
        note: '',
      },
      {
        personKey: '990201',
        year: 2022,
        kind: 'opening',
        amountMinor: 100,
        currency: 'BGN',
        note: '',
      },
      {
        personKey: '990201',
        year: 2022,
        kind: 'payment',
        amountMinor: 0,
        currency: 'BGN',
        note: '',
      },
      {
        personKey: '990201',
        year: 2022,
        kind: 'payment',
        amountMinor: -5,
        currency: 'BGN',
        note: '',
      },
      {
        personKey: '990201',
        year: 2022,
        kind: 'payment',
        amountMinor: 8.5,
        currency: 'BGN',
        note: '',
      },
      {
        personKey: '990201',
        year: 2022,
        kind: 'payment',
        amountMinor: 5,
        currency: 'BGN',
        note: 'x'.repeat(201),
      },
      { personKey: ' ', year: 2022, kind: 'payment', amountMinor: 5, currency: 'BGN', note: '' },
    ];
    const db = fakeDatabase(known);
    const result = await loadLegacyDues({
      entries: bad,
      batchId: BATCH,
      actor: ACTOR,
      send: db.send,
      log: () => {},
    });
    expect(db.calls).toHaveLength(0);
    expect(result).toEqual({
      sent: 0,
      loaded: 0,
      duplicates: 0,
      unmatched: 0,
      skipped: bad.length,
    });
  });

  it('a dry run writes nothing and prints sums and keys only', async () => {
    const db = fakeDatabase(known);
    const lines: string[] = [];
    const result = await loadLegacyDues({
      entries,
      batchId: BATCH,
      actor: ACTOR,
      send: db.send,
      dryRun: true,
      log: (l) => lines.push(l),
    });
    expect(db.calls).toHaveLength(0);
    expect(result.sent).toBe(0);
    const text = lines.join('\n');
    expect(text).toContain('dry run');
    expect(text).toContain('2022 (BGN, minor units): due 6000, paid 18000');
    expect(text).toContain('opening (BGN, minor units): due 6550, paid 0');
    expect(text).toContain('990203: balance 1278 euro cents');
    expect(text).not.toMatch(/Тестово|@|\+359/);
  });
});

describe('summarizeLegacyDues', () => {
  it('computes the balance per person as SQL would: opening plus charges minus payments, in euro cents', () => {
    const summary = summarizeLegacyDues(deriveLegacyEntries(person('990202')));
    // 60 + 120 leva charged, 60 leva paid: 120 leva owed, converted per entry as SQL does
    expect(summary.balances).toEqual([
      {
        personKey: '990202',
        balanceCents:
          toEuroCents(6000, 'BGN') + toEuroCents(12000, 'BGN') - toEuroCents(6000, 'BGN'),
      },
    ]);
    expect(summary.people).toBe(1);
  });
});
