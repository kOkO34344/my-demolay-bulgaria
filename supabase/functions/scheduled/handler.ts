/**
 * `POST scheduled`, called by the scheduler and by the owner. Only the cron or the scheduler key
 * gets as far as the database. Every run is recorded in `job_runs`; a failed one is also mailed to
 * the alert addresses, at most once per job and day.
 */
import {
  scheduledRequestSchema,
  type ScheduledJob,
  type ScheduledResponse,
} from '../../contracts/functions.ts';
import { renderJobAlert } from '../_shared/core/checkpointMessage.ts';
import type { Config } from '../_shared/core/config.ts';
import { EdgeError } from '../_shared/core/errors.ts';
import type { EmailProvider } from '../_shared/core/providers/types.ts';
import { callRpc, takeCounter } from '../_shared/core/signupCounters.ts';
import { requireCronKey } from '../_shared/deno/clients.ts';
import { allowedOrigins, loadConfig, type Env } from '../_shared/deno/env.ts';
import { handle } from '../_shared/deno/serve.ts';
import { auditCheckpoint } from './jobs/auditCheckpoint.ts';
import { authOrphans } from './jobs/authOrphans.ts';
import { duesDaily } from './jobs/duesDaily.ts';
import { purge } from './jobs/purge.ts';
import { seniorTransition } from './jobs/seniorTransition.ts';
import { sweepStorage } from './jobs/sweepStorage.ts';
import {
  sendToOwner,
  utcDate,
  type Database,
  type Job,
  type JobContext,
  type JobResult,
} from './jobs/types.ts';

export interface Services {
  database: Database;
  emailProvider: EmailProvider;
}

const JOBS: Record<ScheduledJob, Job> = {
  purge,
  'sweep-storage': sweepStorage,
  'audit-checkpoint': auditCheckpoint,
  'auth-orphans': authOrphans,
  'senior-transition': seniorTransition,
  'dues-daily': duesDaily,
};

async function alertFailure(context: JobContext, job: ScheduledJob): Promise<void> {
  try {
    // A refusal throws: this job was already reported today.
    await takeCounter(
      context.database,
      context.config.CODE_HMAC_PEPPER,
      { kind: 'alert', subject: job, max: 1, unit: 'day' },
      context.now,
    );
  } catch (error) {
    context.log.warn('alert_skipped', { error: error instanceof Error ? error.name : 'unknown' });
    return;
  }
  const date = utcDate(context.now());
  await sendToOwner(
    context,
    context.config.ALERT_EMAIL_TO,
    renderJobAlert({ job, date }),
    `alert-job:${job}:${date}`,
  );
}

async function run(context: JobContext, job: ScheduledJob): Promise<ScheduledResponse> {
  let result: JobResult;
  try {
    result = await JOBS[job](context);
  } catch (error) {
    context.log.error('job_failed', {
      job,
      error: error instanceof Error ? error.name : 'unknown',
    });
    result = { ok: false, summary: { error: 'failed' } };
  }
  if (!result.ok && !result.alerted) await alertFailure(context, job);
  await callRpc(context.database, 'job_run_record', {
    p_job: job,
    p_ok: result.ok,
    p_summary: result.summary,
  });
  context.log.info('job_run', { job, ok: result.ok });
  return { job, ok: result.ok, summary: result.summary };
}

export function scheduledHandler(
  env: Env,
  connect: (config: Config) => Services,
  write?: (line: string) => void,
  now: () => number = Date.now,
) {
  return handle(
    {
      name: 'scheduled',
      methods: ['POST'],
      origins: allowedOrigins(env),
      ...(write && { write }),
    },
    async ({ req, rawBody, log }) => {
      const notConfigured = new EdgeError('edgeErrors.errors.notConfigured', 503);
      let config: Config;
      try {
        config = loadConfig(env);
      } catch {
        throw notConfigured;
      }
      requireCronKey(req, config, { allowScheduler: true });

      // Parsed here and not by `handle`, so a stranger learns nothing about the request shape.
      let json: unknown;
      try {
        json = JSON.parse(rawBody);
      } catch {
        json = undefined;
      }
      const request = scheduledRequestSchema.safeParse(json);
      if (!request.success) throw new EdgeError('edgeErrors.errors.invalidRequest', 422);

      const pepper = config.CODE_HMAC_PEPPER;
      if (!pepper) throw notConfigured;
      let services: Services;
      try {
        services = connect(config);
      } catch {
        log.error('configuration_invalid');
        throw notConfigured;
      }
      return await run(
        { ...services, config: { ...config, CODE_HMAC_PEPPER: pepper }, log, now },
        request.data.job,
      );
    },
  );
}
