import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '../..');
const script = path.join(root, 'scripts/gen-email-templates.mjs');

interface Generator {
  FRAGMENTS_DIR: string;
  I18N_DIR: string;
  generate: (options: {
    check?: boolean;
    i18nDir?: string;
    fragmentsDir?: string;
    outDir?: string;
  }) => Promise<string[]>;
}
const { FRAGMENTS_DIR, I18N_DIR, generate } = (await import(
  /* @vite-ignore */ script
)) as Generator;

let dir: string;
let out: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'dm-templates-'));
  out = mkdtempSync(path.join(tmpdir(), 'dm-templates-out-'));
  cpSync(FRAGMENTS_DIR, dir, { recursive: true });
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  rmSync(out, { recursive: true, force: true });
});

describe('gen-email-templates', () => {
  it('the committed templates are up to date', () => {
    const run = spawnSync(process.execPath, [script, '--check'], { encoding: 'utf8' });
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
  });

  it('fails with a diff when a fragment changes without regeneration', async () => {
    await generate({ fragmentsDir: dir, outDir: out });
    expect(await generate({ check: true, fragmentsDir: dir, outDir: out })).toEqual([]);

    const file = path.join(dir, 'messages.en.json');
    writeFileSync(
      file,
      readFileSync(file, 'utf8').replace('New announcement:', 'Fresh announcement:'),
    );
    const problems = await generate({ check: true, fragmentsDir: dir, outDir: out });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('notifications.en.json is out of date');
    expect(problems[0]).toContain('Fresh announcement:');
  });

  it('fails when a label of a code changes without regeneration', async () => {
    const central = path.join(dir, 'central');
    cpSync(path.join(I18N_DIR, 'en.json'), path.join(central, 'en.json'));
    cpSync(path.join(I18N_DIR, 'bg.json'), path.join(central, 'bg.json'));
    const options = { i18nDir: central, fragmentsDir: dir, outDir: out };
    await generate(options);
    const file = path.join(central, 'bg.json');
    writeFileSync(file, readFileSync(file, 'utf8').replaceAll('"Обител"', '"Клон"'));
    const problems = await generate({ ...options, check: true });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('labels.bg.json is out of date');
  });
});
