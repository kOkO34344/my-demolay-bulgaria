import { spawnSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const repo = path.resolve(import.meta.dirname, '../..');

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'dm-secrets-'));
  mkdirSync(path.join(dir, 'scripts'));
  cpSync(path.join(repo, 'scripts/check-secrets.sh'), path.join(dir, 'scripts/check-secrets.sh'));
  spawnSync('git', ['init', '-q'], { cwd: dir });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function scan(files: Record<string, string>, { track = true } = {}) {
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text);
  if (track) spawnSync('git', ['add', '-A', '-f'], { cwd: dir });
  return spawnSync('bash', [path.join(dir, 'scripts/check-secrets.sh')], { encoding: 'utf8' });
}

const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
const jwt = (role: string, secret = 'some other secret') => {
  const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ iss: 'supabase-demo', role, exp: 1983812996 })}`;
  return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`;
};
// Built from pieces, so that this file holds nothing the scan would find.
const join = (...parts: string[]) => parts.join('');

describe('check-secrets.sh', () => {
  it.each([
    ['a service_role JWT', jwt('service_role')],
    ['a secret key', join('sb_', 'secret_', 'A1b2C3d4E5f6')],
    ['a Resend key', join('r', 'e_', 'a'.repeat(24))],
    ['a webhook secret', join('wh', 'sec_', 'QUJDREVGR0hJSktMTU5PUFFS')],
    ['a SendGrid key', join('S', 'G.', 'x'.repeat(22), '.', 'y'.repeat(30))],
    ['a Twilio SID', join('A', 'C', '0123456789abcdef'.repeat(2))],
    ['an auth token', join('TWILIO_AUTH_', 'TOKEN=', 'deadbeefdeadbeef')],
    ['a Gmail app password', join('GMAIL_APP_', 'PASSWORD=', 'abcdabcdabcdabcd')],
    ['a spaced app password', join('GMAIL_APP_', 'PASSWORD="', 'abcd efgh ijkl mnop')],
    ['a database password setting', join('SUPABASE_DB_', 'PASSWORD=', 'Sup3r-S3cret!')],
    ['a private key', join('-----BEGIN ', 'PRIVATE KEY-----')],
    ['a database password', join('postgres', '://postgres.ref:', 'S3cretPw', '@host:5432/db')],
    ['an access token', join('sb', 'p_', 'a1'.repeat(20))],
  ])('fails on %s without printing it', (_, sample) => {
    const result = scan({ 'file.txt': `x = "${sample}"\n` });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('file.txt:1');
    expect(result.stderr).not.toContain(sample);
  });

  it('fails on a tracked .env file, not on an example', () => {
    expect(scan({ '.env.example': 'A=1\n' }).status).toBe(0);
    expect(scan({ '.env.production': 'A=1\n' }).status).toBe(1);
  });

  it('allows the local demo values, placeholders and names', () => {
    const result = scan({
      'a.txt': [
        jwt('service_role', 'super-secret-jwt-token-with-at-least-32-characters-long'),
        jwt('anon'),
        'postgresql://postgres:postgres@127.0.0.1:54322/postgres',
        "postgresql://postgres.<ref>:<password>@host, startsWith('sb_secret_'), TWILIO_AUTH_TOKEN=",
        'SUPABASE_DB_PASSWORD=<database password> GMAIL_APP_PASSWORD="$PASSWORD" GMAIL_APP_PASSWORD=',
      ].join('\n'),
    });
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('scans tracked files only', () => {
    spawnSync('git', ['add', '-A'], { cwd: dir });
    expect(scan({ 'untracked.txt': jwt('service_role') }, { track: false }).status).toBe(0);
  });

  it('the repository itself is clean', () => {
    const result = spawnSync('bash', [path.join(repo, 'scripts/check-secrets.sh')], {
      encoding: 'utf8',
    });
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });
});
