/**
 * `scheduled` on a running full stack, and the schedule SQL: every job records its run, the audit
 * checkpoint mails the head of the chain, and pg_cron's own command reaches the function through
 * pg_net. The schedules are removed again, so nothing runs in the background of later tests.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  fn,
  local,
  query,
  resetLimits,
  root,
  running,
  sink,
  slotNumber,
} from '../../tools/functions-stack';

const JOBS = ['purge', 'sweep-storage', 'audit-checkpoint', 'auth-orphans'] as const;

const run = (job: string) =>
  fn<{ job: string; ok: boolean; summary: Record<string, unknown> }>('scheduled', {
    headers: { 'x-dm-cron-key': local.CRON_SECRET ?? '' },
    body: { job },
  });

const runsOf = async (job: string) =>
  Number(
    (
      await query<{ n: string }>('select count(*) as n from public.job_runs where job = $1', [job])
    )[0]?.n ?? 0,
  );

describe.skipIf(!running)('scheduled jobs', () => {
  const bin = mkdtempSync(path.join(tmpdir(), 'dm-psql-'));

  beforeAll(async () => {
    await resetLimits();
    // This machine need not have psql: the script's one runs inside the database container.
    const psql = path.join(bin, 'psql');
    writeFileSync(
      psql,
      `#!/bin/sh\nexec docker exec -i supabase_db_dm-slot${slotNumber} psql -U postgres -X -q -v ON_ERROR_STOP=1 -f -\n`,
    );
    chmodSync(psql, 0o755);
  });
  afterAll(async () => {
    await query("select cron.unschedule(jobid) from cron.job where jobname like 'dm-%'").catch(
      () => undefined,
    );
    await query("delete from vault.secrets where name in ('project_url', 'scheduler_key')").catch(
      () => undefined,
    );
    rmSync(bin, { recursive: true, force: true });
  });

  it.each(JOBS)('runs %s and records it', async (job) => {
    const before = await runsOf(job);
    const answer = await run(job);
    expect(answer.status).toBe(200);
    expect(answer.body).toMatchObject({ job, ok: true });
    expect(await runsOf(job)).toBe(before + 1);
  });

  it('mails the head of the audit chain to the checkpoint address', async () => {
    const answer = await run('audit-checkpoint');
    expect(answer.body.summary).toMatchObject({ chainOk: true, delivery: 'email' });
    const [mail] = await sink(local.AUDIT_CHECKPOINT_EMAIL_TO ?? '');
    expect(mail?.text).toContain(String(answer.body.summary.seq));
  });

  it('applies the schedules, whose own command reaches the function', async () => {
    const applied = spawnSync('bash', [path.join(root, 'scripts/apply-schedules.sh')], {
      encoding: 'utf8',
      env: {
        PATH: `${bin}:${process.env.PATH ?? ''}`,
        SCHEDULE_PROJECT_URL: 'http://kong:8000',
        SCHEDULE_DB_URL: 'postgresql://postgres:postgres@127.0.0.1:5432/postgres',
        SCHEDULER_KEY: local.SCHEDULER_KEY ?? '',
      },
    });
    expect(applied.status).toBe(0);
    const jobs = await query<{ jobname: string; command: string }>(
      "select jobname, command from cron.job where jobname like 'dm-%'",
    );
    expect(jobs).toHaveLength(11);

    const before = await runsOf('purge');
    await query(jobs.find((job) => job.jobname === 'dm-purge')?.command ?? '');
    await expect.poll(() => runsOf('purge'), { timeout: 30_000 }).toBeGreaterThan(before);
  });
});
