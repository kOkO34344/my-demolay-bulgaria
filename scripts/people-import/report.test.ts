import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
  mkdirSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { run } from './index.ts';
import { buildReport } from './report.ts';
import { suggestCandidates } from './merge.ts';
import { suggestionsCsv } from './report.ts';
import { columns, FIXTURES, NOW, runMerge } from './testSupport.ts';

const GOLDEN = path.join(FIXTURES, 'golden');

function tmp() {
  return mkdtempSync(path.join(os.tmpdir(), 'people-import-test-'));
}

async function dryRun(reportDir: string) {
  const lines: string[] = [];
  await run(
    [
      '--csv',
      path.join(FIXTURES, 'people.csv'),
      '--ledger',
      path.join(FIXTURES, 'ledger.csv'),
      '--overrides',
      path.join(FIXTURES, 'overrides.json'),
      '--report-dir',
      reportDir,
    ],
    {
      log: (l) => lines.push(l),
      now: () => NOW,
      env: {},
      repoRoot: path.resolve(import.meta.dirname, '../..'),
      columns,
    },
  );
  return lines;
}

describe('the dry run on the fixtures', () => {
  it('writes the report, byte for byte against the golden files', async () => {
    const dir = tmp();
    await dryRun(dir);
    const names = readdirSync(dir).sort();
    if (process.env.UPDATE_GOLDEN === '1') {
      mkdirSync(GOLDEN, { recursive: true });
      for (const name of names)
        writeFileSync(path.join(GOLDEN, `${name}.golden`), readFileSync(path.join(dir, name)));
    }
    const golden = readdirSync(GOLDEN)
      .filter((n) => n.endsWith('.golden'))
      .map((n) => n.slice(0, -'.golden'.length))
      .sort();
    expect(names).toEqual(golden);
    for (const name of names) {
      expect(readFileSync(path.join(dir, name), 'utf8'), name).toBe(
        readFileSync(path.join(GOLDEN, `${name}.golden`), 'utf8'),
      );
    }
  });

  it('creates the report files with mode 0600', async () => {
    const dir = tmp();
    await dryRun(dir);
    for (const name of readdirSync(dir)) {
      expect(statSync(path.join(dir, name)).mode & 0o777, name).toBe(0o600);
    }
  });

  it('contacts no database and says so', async () => {
    const lines = await dryRun(tmp());
    expect(lines.at(-1)).toBe('Dry run: no database was contacted.');
  });

  it('prefixes cells that start with a formula character', () => {
    const { csv, ledger, merged } = runMerge();
    merged.discrepancies.push({
      demId: '990001',
      field: 'phone',
      csvValue: '=1+1',
      ledgerValue: '@x',
    });
    const files = buildReport({ csv, ledger, merged, now: NOW, legacyEntries: [] });
    expect(files['discrepancies.csv']).toContain("'=1+1");
    expect(files['discrepancies.csv']).toContain("'@x");
  });

  it('lists the summary counts the owner needs', () => {
    const { csv, ledger, merged } = runMerge();
    const summary = JSON.parse(
      buildReport({ csv, ledger, merged, now: NOW, legacyEntries: [] })['summary.json'] as string,
    );
    expect(summary.people.minors).toBe(1);
    expect(summary.people.noBirthDate).toBe(1);
    expect(summary.ledger.createdWithoutDemId).toBe(1);
    expect(summary.legacyDues.ledgerRows).toBe(6);
  });

  it('reports the unclear phones by key and header, and their counts', () => {
    const { csv, merged } = runMerge();
    merged.unclearPhones.length = 0;
    merged.unclearPhones.push({ key: '990001', column: 'Preferred Phone' });
    const ledger = null;
    const files = buildReport({ csv, ledger, merged, now: NOW, legacyEntries: [] });
    expect(files['unclear-phones.csv']).toBe('source,key,column\r\ncsv,990001,Preferred Phone');
    expect(JSON.parse(files['summary.json'] as string).unclearPhones).toEqual({
      csv: 1,
      ledger: 0,
    });
  });

  it('writes suggestions only as a list of candidates', () => {
    const { ledger, merged } = runMerge();
    const csv = suggestionsCsv(suggestCandidates(ledger?.rows ?? [], merged.people));
    expect(csv).toContain('11,990007');
  });

  it('writes the legacy dues preview per person and year', () => {
    const { csv, ledger, merged } = runMerge();
    const files = buildReport({ csv, ledger, merged, now: NOW, legacyEntries: [] });
    const lines = (files['legacy-dues-preview.csv'] as string).split('\r\n');
    expect(lines[0]).toBe('DeM ID,year,sum of months (minor units),paid,due,opening debt');
    expect(lines).toContain('990001,2026,6000,6000,0,1050');
    expect(existsSync(GOLDEN)).toBe(true);
  });
});
