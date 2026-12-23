import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '../..');
const script = path.join(root, 'scripts/apply-schedules.sh');

const KEY = 'test-scheduler-key-0001';
const env = {
  SCHEDULE_PROJECT_URL: 'https://abcdefghijklmnopqrst.supabase.co',
  SCHEDULE_DB_URL: 'postgresql://postgres.ref:p%40ss-word@pooler.example.org:5432/postgres',
  SCHEDULER_KEY: KEY,
  CRON_SECRET: 'cron-secret-never-passed-on',
};

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'dm-schedules-'));
  // A psql that records its arguments, its environment and what it reads.
  const psql = path.join(dir, 'psql');
  writeFileSync(
    psql,
    `#!/bin/sh\nprintf '%s\\n' "$@" > "${dir}/args"\nenv > "${dir}/env"\ncat > "${dir}/stdin"\n`,
  );
  chmodSync(psql, 0o755);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function run(args: string[] = [], overrides: Partial<Record<keyof typeof env, string>> = {}) {
  return spawnSync('bash', [script, ...args], {
    encoding: 'utf8',
    env: { PATH: `${dir}:${process.env.PATH ?? ''}`, ...env, ...overrides },
  });
}

const recorded = (name: string) => readFileSync(path.join(dir, name), 'utf8');
const called = () => existsSync(path.join(dir, 'args'));

describe('apply-schedules.sh', () => {
  it('--dry-run prints the SQL with masked values and calls nothing', () => {
    const result = run(['--dry-run']);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("'<scheduler_key>'");
    expect(result.stdout).toContain("'<project_url>'");
    expect(result.stdout).toContain("cron.schedule('dm-outbox'");
    expect(result.stdout).not.toMatch(/^\\/m);
    const all = result.stdout + result.stderr;
    for (const secret of [KEY, env.CRON_SECRET, 'p%40ss', 'abcdefghijklmnopqrst']) {
      expect(all).not.toContain(secret);
    }
    expect(result.stderr).toContain('paused project runs no cron');
    expect(called()).toBe(false);
  });

  it('--dry-run needs no environment', () => {
    const result = run(['--dry-run'], {
      SCHEDULE_PROJECT_URL: '',
      SCHEDULE_DB_URL: '',
      SCHEDULER_KEY: '',
    });
    expect(result.status).toBe(0);
  });

  it('passes the values on standard input, never in arguments, output or CRON_SECRET', () => {
    const result = run();
    expect(result.stderr).not.toContain(KEY);
    expect(result.status).toBe(0);
    expect(result.stdout).not.toContain(KEY);

    const stdin = recorded('stdin');
    expect(stdin).toContain(`\\set scheduler_key '${KEY}'\n`);
    expect(stdin).toContain(`\\set project_url '${env.SCHEDULE_PROJECT_URL}'\n`);
    expect(stdin).toContain("cron.schedule('dm-audit-checkpoint'");

    const args = recorded('args');
    expect(args).toContain('ON_ERROR_STOP=1');
    expect(args).toContain('postgresql://postgres.ref@pooler.example.org:5432/postgres');
    expect(args).not.toContain(KEY);
    expect(args).not.toContain('ss-word');

    const environment = recorded('env');
    expect(environment).toContain('PGPASSWORD=p@ss-word\n');
    expect(environment).not.toContain('SCHEDULER_KEY');
    for (const text of [stdin, args, environment]) {
      expect(text).not.toContain(env.CRON_SECRET);
    }
  });

  it('never falls back to CRON_SECRET', () => {
    const result = run([], { SCHEDULER_KEY: '' });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('SCHEDULER_KEY');
    expect(called()).toBe(false);
  });

  it.each([
    'http://127.0.0.1:63321',
    'http://localhost:54321',
    'http://kong:8000',
    'https://abcdefghijklmnopqrst.supabase.co/',
  ])('accepts %s', (url) => {
    expect(run([], { SCHEDULE_PROJECT_URL: url }).status).toBe(0);
  });

  it.each([
    '',
    'http://abcdefghijklmnopqrst.supabase.co',
    'https://example.org',
    'https://abc.supabase.co.example.org',
    'http://localhost.example.org',
    "https://abc.supabase.co'; drop table x; --",
  ])('refuses the project URL %j', (url) => {
    const result = run([], { SCHEDULE_PROJECT_URL: url });
    expect(result.status).toBe(1);
    expect(called()).toBe(false);
  });

  it('refuses a key psql could read as something else, without printing it', () => {
    const bad = "abcdefghijklmnop'\\! id";
    const result = run([], { SCHEDULER_KEY: bad });
    expect(result.status).toBe(1);
    expect(result.stderr).not.toContain('abcdefghijklmnop');
    expect(called()).toBe(false);
  });

  it('refuses an unknown argument and a missing database address', () => {
    expect(run(['--force']).status).toBe(2);
    expect(run([], { SCHEDULE_DB_URL: '' }).status).toBe(1);
    expect(called()).toBe(false);
  });
});
