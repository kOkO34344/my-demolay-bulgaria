import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ServiceClient } from './client.ts';
import { BATCH_SIZE, isInside, main, run, type RunDeps } from './index.ts';
import { parseCsv } from '../../apps/member/src/domain/rules/csvRead.ts';
import { columns, FIXTURES, NOW, baseColumns } from './testSupport.ts';

const REPO = path.resolve(import.meta.dirname, '../..');
const CSV = path.join(FIXTURES, 'people.csv');
const LEDGER = path.join(FIXTURES, 'ledger.csv');
const OVERRIDES = path.join(FIXTURES, 'overrides.json');

const tmp = () => mkdtempSync(path.join(os.tmpdir(), 'people-import-test-'));

function deps(over: Partial<RunDeps> = {}): RunDeps & { lines: string[] } {
  const lines: string[] = [];
  return {
    log: (l) => lines.push(l),
    now: () => NOW,
    env: {},
    repoRoot: REPO,
    columns,
    ...over,
    lines,
  };
}

/** An in-memory fake of service_person_import: upsert by importKey, equal hash changes nothing. */
function fakeClient() {
  const store = new Map<string, string>();
  const calls: { fn: string; size: number }[] = [];
  const client: ServiceClient = {
    resolveActor: () => Promise.resolve('00000000-0000-4000-8000-000000000001'),
    rpc: (fn, args) => {
      // The old-debts step (M2f.6, only with --confirm-legacy-totals) is tested in legacy-dues.test.ts.
      if (fn === 'service_dues_import_legacy') return Promise.resolve({ loaded: 0, unmatched: 0 });
      const people = (args.p as { people: { core: { importKey: string }; sourceHash: string }[] })
        .people;
      calls.push({ fn, size: people.length });
      let created = 0;
      let updated = 0;
      let unchanged = 0;
      for (const p of people) {
        const key = p.core.importKey;
        const prior = store.get(key);
        if (prior === undefined) created += 1;
        else if (prior === p.sourceHash) unchanged += 1;
        else updated += 1;
        store.set(key, p.sourceHash);
      }
      return Promise.resolve({ created, updated, unchanged });
    },
  };
  return { client, store, calls };
}

const APPLY_ENV = {
  SUPABASE_URL: 'https://fictionalref.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'fictional-key',
};
const applyArgs = (dir: string, extra: string[] = []) => [
  '--csv',
  CSV,
  '--ledger',
  LEDGER,
  '--overrides',
  OVERRIDES,
  '--report-dir',
  dir,
  '--apply',
  '--actor-email',
  'sysadmin@example.test',
  '--confirm-production',
  ...extra,
];

afterEach(() => vi.restoreAllMocks());

describe('guards', () => {
  it('refuses --report-dir inside the repository, also through a relative path', async () => {
    await expect(
      run(['--csv', CSV, '--report-dir', path.join(REPO, 'out')], deps()),
    ).rejects.toThrow(/outside the repository/);
    await expect(
      run(['--csv', CSV, '--report-dir', path.join(REPO, 'apps', '..', 'x')], deps()),
    ).rejects.toThrow(/outside the repository/);
    expect(isInside(REPO, os.tmpdir())).toBe(false);
    expect(isInside(REPO, path.join(REPO, 'a', 'b'))).toBe(true);
  });

  it('needs --csv and --report-dir', async () => {
    await expect(run([], deps())).rejects.toThrow(/missing/);
  });

  it('refuses --apply without every guard, before reading anything', async () => {
    const { client, calls } = fakeClient();
    const d = deps({ client, env: APPLY_ENV, ask: () => Promise.resolve('fictionalref') });
    await expect(
      run(['--csv', CSV, '--report-dir', tmp(), '--apply', '--actor-email', 'a@example.test'], d),
    ).rejects.toThrow(/every guard/);
    await expect(
      run(['--csv', CSV, '--report-dir', tmp(), '--apply', '--confirm-production'], d),
    ).rejects.toThrow(/every guard/);
    await expect(
      run(applyArgs(tmp()), deps({ client, env: {}, ask: () => Promise.resolve('x') })),
    ).rejects.toThrow(/Environment variables are missing/);
    expect(calls).toEqual([]);
  });

  it('refuses a wrong typed project reference and writes nothing', async () => {
    const { client, calls } = fakeClient();
    await expect(
      run(applyArgs(tmp()), deps({ client, env: APPLY_ENV, ask: () => Promise.resolve('wrong') })),
    ).rejects.toThrow(/does not match/);
    expect(calls).toEqual([]);
  });

  it('a dry run never needs the environment and never calls the client', async () => {
    const { client, calls } = fakeClient();
    const d = deps({ client });
    const result = await run(['--csv', CSV, '--report-dir', tmp(), '--ledger', LEDGER], d);
    expect(result.exitCode).toBe(0);
    expect(calls).toEqual([]);
  });

  it('logs unmapped headers as counts and masked forms, never whole', async () => {
    const { client } = fakeClient();
    const d = deps({ client });
    await run(['--csv', CSV, '--report-dir', tmp(), '--ledger', LEDGER], d);
    const text = d.lines.join('\n');
    expect(text).toContain('Unmapped headers: 3');
    expect(text).toContain('Ext…(17)');
    expect(text).not.toContain('Extra Fictional');
  });

  it('git ignores the report and overrides paths', () => {
    for (const p of [
      '.people-import-out/summary.json',
      'scripts/people-import/out/summary.json',
      'scripts/people-import/overrides.local.json',
      'private-data/people.csv',
      'members.local.csv',
    ]) {
      expect(() => execFileSync('git', ['check-ignore', '-q', p], { cwd: REPO }), p).not.toThrow();
    }
  });
});

describe('apply against an in-memory fake of service_person_import', () => {
  it('writes in batches of 50 and a second run changes nothing', async () => {
    expect(BATCH_SIZE).toBe(50);
    const { client, store, calls } = fakeClient();
    const ask = () => Promise.resolve('fictionalref');
    const first = await run(applyArgs(tmp()), deps({ client, env: APPLY_ENV, ask }));
    expect(first.applied).toEqual({ created: 12, updated: 0, unchanged: 0, skippedClaimed: 0 });
    expect(store.size).toBe(12);
    const second = await run(applyArgs(tmp()), deps({ client, env: APPLY_ENV, ask }));
    expect(second.applied).toEqual({ created: 0, updated: 0, unchanged: 12, skippedClaimed: 0 });
    expect(calls.every((c) => c.fn === 'service_person_import')).toBe(true);
  });

  it('sends 120 people in three batches (50, 50, 20)', async () => {
    const dir = tmp();
    const header = baseColumns.csv.columns.map((c) => c.header);
    const idCol = header.indexOf('DeMolay ID');
    const lastCol = header.indexOf('Last Name');
    const codeCol = header.indexOf('Listed Org No');
    const rows = Array.from({ length: 120 }, (_, i) => {
      const cells = header.map(() => '');
      cells[idCol] = String(990100 + i);
      cells[lastCol] = `Fictional${i}`;
      cells[codeCol] = '066033';
      return cells.join(',');
    });
    const file = path.join(dir, 'many.csv');
    writeFileSync(file, `${header.join(',')}\n${rows.join('\n')}\n`);
    const { client, calls } = fakeClient();
    await run(
      [
        '--csv',
        file,
        '--report-dir',
        path.join(dir, 'report'),
        '--apply',
        '--actor-email',
        'a@example.test',
        '--confirm-production',
      ],
      deps({
        client,
        env: APPLY_ENV,
        ask: () => Promise.resolve('fictionalref'),
        columns: baseColumns,
      }),
    );
    expect(calls.map((c) => c.size)).toEqual([50, 50, 20]);
  });

  it('skips the old debts without --confirm-legacy-totals and says so', async () => {
    const { client } = fakeClient();
    const d = deps({ client, env: APPLY_ENV, ask: () => Promise.resolve('fictionalref') });
    await run(applyArgs(tmp()), d);
    expect(d.lines.join('\n')).toMatch(/old debts were not loaded/);
    const d2 = deps({ client, env: APPLY_ENV, ask: () => Promise.resolve('fictionalref') });
    await run(applyArgs(tmp(), ['--confirm-legacy-totals']), d2);
    expect(d2.lines.join('\n')).not.toMatch(/old debts were not loaded/);
  });

  it('records the apply counts in the summary', async () => {
    const { client } = fakeClient();
    const dir = tmp();
    await run(
      applyArgs(dir),
      deps({ client, env: APPLY_ENV, ask: () => Promise.resolve('fictionalref') }),
    );
    const summary = JSON.parse(readFileSync(path.join(dir, 'summary.json'), 'utf8')) as {
      apply: { created: number };
    };
    expect(summary.apply.created).toBe(12);
  });

  it('writes no account, role or email: only service_person_import is called', async () => {
    const { client, calls } = fakeClient();
    await run(
      applyArgs(tmp()),
      deps({ client, env: APPLY_ENV, ask: () => Promise.resolve('fictionalref') }),
    );
    expect([...new Set(calls.map((c) => c.fn))]).toEqual(['service_person_import']);
  });
});

describe('logging', () => {
  /** Every cell value of the fixture files that could identify a person. */
  function fixtureValues(): string[] {
    const values = new Set<string>();
    for (const file of [CSV, LEDGER]) {
      for (const record of parseCsv(readFileSync(file, 'utf8')).slice(file === LEDGER ? 2 : 1)) {
        for (const f of record.fields) if (f.trim().length >= 4) values.add(f.trim());
      }
    }
    // Header names are printed on purpose and are not personal data.
    const headers = new Set(
      parseCsv(readFileSync(CSV, 'utf8'))[0]?.fields.concat(
        parseCsv(readFileSync(LEDGER, 'utf8'))[1]?.fields ?? [],
      ),
    );
    return [...values].filter((v) => !headers.has(v));
  }

  it('never prints a fixture value: console and stdout are scanned', async () => {
    const out: string[] = [];
    for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, method).mockImplementation((...a: unknown[]) => void out.push(a.join(' ')));
    }
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => {
      out.push(String(chunk));
      return true;
    });
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array) => {
      out.push(String(chunk));
      return true;
    });
    const dir = tmp();
    // The real entry point, with the real console: a dry run on the fixtures (default columns
    // abort on the fixture ledger's name column, which prints header names only).
    await main(['--csv', CSV, '--ledger', LEDGER, '--overrides', OVERRIDES, '--report-dir', dir]);
    // A full run through the injected logger that writes to the console.
    await run(['--csv', CSV, '--ledger', LEDGER, '--overrides', OVERRIDES, '--report-dir', dir], {
      ...deps({ log: (l) => console.log(l) }),
    });
    await main(['--csv', CSV, '--report-dir', path.join(REPO, 'inside')]);
    expect(out.length).toBeGreaterThan(5);
    const text = out.join('\n');
    const values = fixtureValues();
    expect(values.length).toBeGreaterThan(50);
    for (const value of values) expect(text, 'a fixture value was printed').not.toContain(value);
  });

  it('errors name the line and column, never the cell', async () => {
    const dir = tmp();
    const bad = path.join(dir, 'bad.csv');
    mkdirSync(dir, { recursive: true });
    writeFileSync(bad, 'DeMolay ID,Last Name,Listed Org No\n990001,Secretname,123456\n');
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const code = await main(['--csv', bad, '--report-dir', path.join(dir, 'r')]);
    expect(code).toBe(1);
    const text = err.mock.calls.flat().join('\n');
    expect(text).toContain('123…(6)');
    expect(text).not.toContain('123456');
    expect(text).not.toContain('Secretname');
  });
});
