import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const file = path.resolve(import.meta.dirname, '../../.github/workflows/e2e-supabase.yml');
const text = readFileSync(file, 'utf8');
/** The workflow without its comment lines, so the header may mention what the job does not use. */
const code = text
  .split('\n')
  .filter((line) => !line.trimStart().startsWith('#'))
  .join('\n');

describe('e2e-supabase workflow', () => {
  it('uses no secret and never names a Supabase URL', () => {
    expect(text).not.toContain('secrets.');
    expect(text).not.toContain('SUPABASE_URL');
    expect(text).not.toMatch(/SERVICE_ROLE|SUPABASE_ANON_KEY/);
  });

  it('keeps the job name and the full-stack settings', () => {
    expect(code).toMatch(/^name: e2e-supabase$/m);
    expect(code).toMatch(/^ {2}e2e-supabase:\n {4}name: e2e-supabase$/m);
    expect(code).toContain("DM_SLOT: '1'");
    expect(code).toContain("DM_STACK: 'full'");
    expect(code).toContain('timeout-minutes: 60');
  });

  it('has read-only permissions and the expected triggers', () => {
    expect(code).toMatch(/^permissions:\n {2}contents: read$/m);
    expect(code).toMatch(/^ {2}pull_request:$/m);
    expect(code).toMatch(/^ {2}push:\n {4}branches: \[main\]$/m);
    expect(code).toContain('concurrency:');
  });

  it('runs the steps in order and stops the stack always', () => {
    const order = [
      'npm ci',
      'npm run e2e:install',
      'scripts/db-slot.sh up',
      'scripts/db-slot.sh reset',
      'npm run stack:prepare',
      'npm run test:integration',
      'npm run test:e2e:db',
      'npm run functions:integration',
      'node scripts/staging-gate.mjs --local',
      'scripts/db-slot.sh down-all',
    ].map((step) => code.indexOf(step));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(code).toMatch(/if: always\(\)\n\s+run: scripts\/db-slot.sh down-all/);
  });

  it('retries the stack start once', () => {
    expect(code).toMatch(/scripts\/db-slot\.sh up \|\|/);
  });
});
