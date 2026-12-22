import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '../..');
const script = path.join(root, 'scripts/gen-email-templates.mjs');

interface Generator {
  FRAGMENTS_DIR: string;
  generate: (options: {
    check?: boolean;
    fragmentsDir?: string;
    outDir?: string;
  }) => Promise<string[]>;
}
const { FRAGMENTS_DIR, generate } = (await import(/* @vite-ignore */ script)) as Generator;

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'dm-templates-'));
  cpSync(FRAGMENTS_DIR, dir, { recursive: true });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('gen-email-templates', () => {
  it('the committed templates are up to date', () => {
    const run = spawnSync(process.execPath, [script, '--check'], { encoding: 'utf8' });
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
  });

  it('fails with a diff when a fragment changes without regeneration', async () => {
    await generate({ fragmentsDir: dir, outDir: dir });
    expect(await generate({ check: true, fragmentsDir: dir, outDir: dir })).toEqual([]);

    const file = path.join(dir, 'messages.en.json');
    writeFileSync(
      file,
      readFileSync(file, 'utf8').replace('New announcement:', 'Fresh announcement:'),
    );
    const problems = await generate({ check: true, fragmentsDir: dir, outDir: dir });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('notifications.en.json is out of date');
    expect(problems[0]).toContain('Fresh announcement:');
  });
});
