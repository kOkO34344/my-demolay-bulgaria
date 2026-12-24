import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { scheduledRequestSchema, sendOutboxRequestSchema } from '../contracts/functions.ts';

const root = path.resolve(import.meta.dirname, '../..');
const sql = readFileSync(path.join(import.meta.dirname, 'schedules.sql'), 'utf8');
const script = readFileSync(path.join(root, 'scripts/apply-schedules.sh'), 'utf8');

const jobs = [
  ...sql.matchAll(/cron\.schedule\('([^']+)', '([^']+)', \$job\$([\s\S]*?)\$job\$\)/g),
].map(([, name = '', cron = '', command = '']) => ({ name, cron, command }));

describe('schedules.sql', () => {
  it('schedules every job once, at its time', () => {
    expect(Object.fromEntries(jobs.map((job) => [job.name, job.cron]))).toEqual({
      'dm-outbox': '* * * * *',
      'dm-digest-daily': '0 4 * * *',
      'dm-digest-weekly': '0 4 * * 1',
      'dm-digest-daily-retry': '20 5-18 * * *',
      'dm-digest-weekly-retry': '20 5-18 * * *',
      'dm-purge': '17 3 * * *',
      'dm-sweep-storage': '40 3 * * *',
      'dm-auth-orphans': '55 3 * * *',
      'dm-audit-checkpoint': '30 2 * * *',
      'dm-senior-transition': '10 1 * * *',
      'dm-dues-daily': '0 5 * * *',
    });
    expect(new Set(jobs.map((job) => job.name)).size).toBe(jobs.length);
    expect(sql.match(/cron\.schedule\(/g)).toHaveLength(jobs.length);
  });

  it('sends each function a body its contract accepts', () => {
    for (const { command } of jobs) {
      const target = /\/functions\/v1\/([a-z-]+)'/.exec(command)?.[1];
      const body: unknown = JSON.parse(/body := '([^']+)'::jsonb/.exec(command)?.[1] ?? '');
      const schema = target === 'scheduled' ? scheduledRequestSchema : sendOutboxRequestSchema;
      expect(['scheduled', 'send-outbox']).toContain(target);
      expect(schema.safeParse(body).success, command).toBe(true);
    }
  });

  it('can be applied again', () => {
    for (const statement of sql.match(/create extension[^;]*;/g) ?? []) {
      expect(statement).toContain('if not exists');
    }
    const unscheduled = /where j\.jobname in \(([\s\S]*?)\);/.exec(sql)?.[1] ?? '';
    expect([...unscheduled.matchAll(/'([^']+)'/g)].map((m) => m[1]).sort()).toEqual(
      jobs.map((job) => job.name).sort(),
    );
    expect(sql).toContain("where j.jobname = 'accounts-purge';");
    expect(sql.lastIndexOf('cron.unschedule')).toBeLessThan(sql.indexOf('cron.schedule('));
    for (const name of ['project_url', 'scheduler_key']) {
      expect(sql).toMatch(
        new RegExp(`vault\\.update_secret\\(s\\.id, :'${name}'\\).*s\\.name = '${name}'`),
      );
      expect(sql).toMatch(
        new RegExp(
          `vault\\.create_secret\\(:'${name}', '${name}',[^\\n]*\\n\\s*where not exists \\(select 1 from vault\\.secrets where name = '${name}'\\)`,
        ),
      );
    }
  });

  it('holds no secret and no project address', () => {
    expect(sql).not.toMatch(/https?:\/\/|supabase\.co|whsec_|eyJ|sb_secret/);
    expect(sql).not.toMatch(/['"][A-Za-z0-9+/=_-]{32,}['"]/);
  });

  it('takes the header value from the scheduler_key entry of Vault only', () => {
    expect(sql).not.toMatch(/cron_key|CRON_SECRET/);
    const header =
      "'x-dm-cron-key', (select decrypted_secret from vault.decrypted_secrets where name = 'scheduler_key'))";
    for (const { command } of jobs) {
      expect(command).toContain(header);
      expect(command).toContain(
        "(select decrypted_secret from vault.decrypted_secrets where name = 'project_url')",
      );
      expect(command).not.toContain(":'");
    }
    expect(sql.match(/'x-dm-cron-key',/g)).toHaveLength(jobs.length);
  });

  it('gets the key from SCHEDULER_KEY', () => {
    expect(script).toContain('key="${SCHEDULER_KEY:-}"');
    expect(script).not.toMatch(/\$\{?CRON_SECRET/);
  });
});
