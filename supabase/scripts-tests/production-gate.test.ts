import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { SCHEDULED_JOBS } from '../contracts/functions';

const repo = path.resolve(import.meta.dirname, '../..');
const sql = readFileSync(path.join(repo, 'scripts/production-gate.sql'), 'utf8');

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'dm-gate-'));
  for (const [name, body] of [
    ['psql', `echo "$@" > "${dir}/args"; printf '%s\\n' "$FAKE_ROWS"`],
    ['curl', `cat > "${dir}/headers"; printf '%s' "$FAKE_HEALTH"`],
  ] as const) {
    writeFileSync(path.join(dir, name), `#!/bin/sh\n${body}\n`);
    chmodSync(path.join(dir, name), 0o755);
  }
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const healthy = '{"ok":true,"env":"production","providers":{"email":"resend","sms":"twilio"}}';

function run(args: string[] = [], env: Record<string, string> = {}) {
  return spawnSync('bash', [path.join(repo, 'scripts/production-gate.sh'), ...args], {
    encoding: 'utf8',
    env: {
      PATH: `${dir}:${process.env.PATH ?? ''}`,
      PRODUCTION_DB_URL: ['postgresql://postgres.ref', 'pw-not-shown@host:5432/postgres'].join(':'),
      PRODUCTION_PROJECT_URL: 'https://abcdefghijklmnopqrst.supabase.co',
      CRON_SECRET: 'cron-not-shown',
      FAKE_ROWS: 'no fictional members|PASS|0',
      FAKE_HEALTH: healthy,
      ...env,
    },
  });
}

describe('production-gate', () => {
  it('passes, without the password or the key in arguments or output', () => {
    const result = run();
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('PASS  health ok');
    expect(run([], { FAKE_HEALTH: healthy.replace('resend', 'gmail') }).status).toBe(0);
    const all = result.stdout + result.stderr + readFileSync(path.join(dir, 'args'), 'utf8');
    expect(all).not.toMatch(/pw-not-shown|cron-not-shown/);
    expect(readFileSync(path.join(dir, 'headers'), 'utf8')).toContain('cron-not-shown');
  });

  it('fails on a failed row and on an unhealthy or sinking project', () => {
    expect(run([], { FAKE_ROWS: 'no tests schema|FAIL|x' }).status).toBe(1);
    expect(run([], { FAKE_HEALTH: healthy.replace('resend', 'sink') }).status).toBe(1);
    expect(run([], { FAKE_HEALTH: '' }).status).toBe(1);
  });

  it('accepts the email-code-only launch: no SMS provider while the switch is off', () => {
    const none = healthy.replace('twilio', 'none');
    const off = 'phone verification switch|PASS|off';
    const result = run([], { FAKE_HEALTH: none, FAKE_ROWS: off });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('PASS  phone verification switch (off)');
    // No row reads as off (the database says so), which is the same state.
    expect(run([], { FAKE_HEALTH: none }).status).toBe(0);
  });

  it('refuses a missing SMS provider while the switch is on, and a switch that is not on or off', () => {
    const none = healthy.replace('twilio', 'none');
    expect(
      run([], { FAKE_HEALTH: none, FAKE_ROWS: 'phone verification switch|PASS|on' }).status,
    ).toBe(1);
    expect(
      run([], { FAKE_HEALTH: healthy, FAKE_ROWS: 'phone verification switch|PASS|on' }).status,
    ).toBe(0);
    expect(
      run([], { FAKE_HEALTH: healthy, FAKE_ROWS: 'phone verification switch|FAIL|maybe' }).status,
    ).toBe(1);
  });

  it('--before-apply asks the database only', () => {
    const result = run(['--before-apply'], { CRON_SECRET: '', PRODUCTION_PROJECT_URL: '' });
    expect(result.status).toBe(0);
    expect(readFileSync(path.join(dir, 'args'), 'utf8')).toContain('before_apply=true');
    expect(result.stdout).not.toContain('health');
  });

  it('refuses without the settings', () => {
    expect(run([], { PRODUCTION_DB_URL: '' }).status).toBe(2);
    expect(run([], { CRON_SECRET: '' }).status).toBe(2);
    expect(run(['--fix']).status).toBe(2);
  });

  it('only reads, and expects every scheduled job', () => {
    expect(sql).toContain('set default_transaction_read_only = on');
    const code = sql.replace(/--.*$/gm, '');
    expect(code).not.toMatch(/\b(insert|update|delete|drop|alter|create|truncate|grant)\b/i);
    for (const job of SCHEDULED_JOBS) expect(sql).toContain(`('${job}')`);
    expect(sql).toContain("'phone verification switch'");
  });
});
