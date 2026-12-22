/** Helpers shared by the tests (not a test file). Fixtures only: every value is fictional. */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { merge, parseOverrides } from './merge.ts';
import { readCsv } from './readCsv.ts';
import { readLedger } from './readLedger.ts';
import type { ChapterCodes, ColumnsConfig } from './types.ts';

const here = import.meta.dirname;
export const FIXTURES = path.join(here, 'fixtures');
export const NOW = new Date('2026-12-22T00:00:00Z');

export const baseColumns = JSON.parse(
  readFileSync(path.join(here, 'columns.json'), 'utf8'),
) as ColumnsConfig;
/** The fixture ledger carries a name column; the shipped default leaves it unset. */
export const columns: ColumnsConfig = { ...baseColumns, ledgerNameColumn: 'Име' };
export const chapterCodes = JSON.parse(
  readFileSync(path.join(here, 'chapter-codes.json'), 'utf8'),
) as ChapterCodes;

export const fixtureText = (name: string): string =>
  readFileSync(path.join(FIXTURES, name), 'utf8');
export const fixtureOverrides = (): unknown =>
  JSON.parse(readFileSync(path.join(FIXTURES, 'overrides.json'), 'utf8'));

export function runMerge(
  options: {
    csv?: string;
    ledger?: string | null;
    overrides?: unknown;
    config?: ColumnsConfig;
  } = {},
) {
  const config = options.config ?? columns;
  const csv = readCsv(options.csv ?? fixtureText('people.csv'), config);
  const ledgerText = options.ledger === undefined ? fixtureText('ledger.csv') : options.ledger;
  const ledger = ledgerText === null ? null : readLedger(ledgerText, config);
  const merged = merge({
    csv,
    ledgerRows: ledger?.rows ?? [],
    overrides: parseOverrides(
      options.overrides === undefined ? fixtureOverrides() : options.overrides,
    ),
    config,
    chapterCodes,
    now: NOW,
  });
  return { csv, ledger, merged };
}

export function person(merged: ReturnType<typeof runMerge>['merged'], key: string) {
  const found = merged.people.find((p) => p.importKey === key);
  if (!found) throw new Error(`fixture person missing: ${key}`);
  return found;
}
