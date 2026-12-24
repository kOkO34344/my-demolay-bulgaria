import { readFileSync } from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { resetDemoData } from '@/data/store';
import { resetClock, setClock } from '@/lib/clock';

import { applyGoldenDues, goldenId } from '../seed/duesGolden';
import { balancesOf, chargesJson, loadState, resolveSubject, today } from '../services/dues';

/**
 * The mock and the SQL give the same charges and balances for the fictional golden people (`supabase/fixtures/dues.golden.json`
 * is what the database test `95_dues_golden.sql` reads back). Ids and references are not compared (the database makes its own);
 * the figures are.
 */

interface GoldenFile {
  balances: Record<string, { balances: unknown; charges: unknown[] | null }>;
}
const golden = JSON.parse(
  readFileSync(
    path.join(import.meta.dirname, '../../../../../../supabase/fixtures/dues.golden.json'),
    'utf8',
  ),
) as GoldenFile;

beforeEach(() => {
  resetDemoData();
  setClock(new Date('2027-01-10T09:00:00Z'));
});
afterEach(() => resetClock());

describe('the golden dues case', () => {
  it('has the people of the fixture', () => {
    expect(Object.keys(golden.balances).length).toBeGreaterThan(5);
  });

  it('gives equal charges and balances in the mock', () => {
    applyGoldenDues(['ch-1', 'ch-2']);
    const state = loadState();
    expect(today()).toBe('2027-01-10');
    for (const [demId, expected] of Object.entries(golden.balances)) {
      const s = resolveSubject(state, goldenId(demId));
      expect(s, demId).not.toBeNull();
      if (!s) continue;
      const charges = chargesJson(state, s, '2027-01-10', 200)
        .map((c) => {
          const { id: _id, reference: _reference, ...rest } = c;
          void _id;
          void _reference;
          return rest;
        })
        .sort((a, b) => (a.periodStart < b.periodStart ? -1 : 1));
      expect(balancesOf(state, s.id, '2027-01-10'), `${demId} balances`).toEqual(expected.balances);
      expect(charges, `${demId} charges`).toEqual(expected.charges ?? []);
    }
  });
});
