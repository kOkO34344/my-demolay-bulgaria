/** What a scheduled job gets, what it answers, and the one way it sends an email. */
import type { Config } from '../../_shared/core/config.ts';
import type { Logger } from '../../_shared/core/log.ts';
import type { EmailProvider } from '../../_shared/core/providers/types.ts';
import type { RenderedEmail } from '../../_shared/core/render.ts';
import { takeCounter, type RpcClient } from '../../_shared/core/signupCounters.ts';

/** The part of the service client the jobs use. */
export interface Database extends RpcClient {
  storage: {
    from(bucket: string): { remove(paths: string[]): PromiseLike<{ error: unknown }> };
  };
  auth: {
    admin: {
      deleteUser(id: string): PromiseLike<{ error: { status?: number | undefined } | null }>;
    };
  };
}

export type JobConfig = Pick<
  Config,
  'ALERT_EMAIL_TO' | 'AUDIT_CHECKPOINT_EMAIL_TO' | 'EMAIL_DAILY_MAX'
> & { CODE_HMAC_PEPPER: string };

export interface JobContext {
  database: Database;
  emailProvider: EmailProvider;
  config: JobConfig;
  log: Logger;
  now: () => number;
}

export interface JobResult {
  ok: boolean;
  /** Counts and flags only: it is stored in `job_runs` and answered to the caller. */
  summary: Record<string, unknown>;
  /** The job already told the owner what failed, so no `alert.job` is needed. */
  alerted?: boolean;
}

export type Job = (context: JobContext) => Promise<JobResult>;

export const MAX_RECIPIENTS = 3;

/**
 * Sends one system message to each address. Every email takes from the one daily budget. A refusal
 * or a failure is counted, never thrown.
 */
export async function sendToOwner(
  context: JobContext,
  addresses: readonly string[],
  email: RenderedEmail,
  idempotencyKey: string,
): Promise<{ sent: number; failed: number }> {
  const result = { sent: 0, failed: 0 };
  for (const [index, to] of addresses.slice(0, MAX_RECIPIENTS).entries()) {
    let reason: string | undefined;
    try {
      await takeCounter(
        context.database,
        context.config.CODE_HMAC_PEPPER,
        {
          kind: 'email_day_total',
          subject: 'all',
          max: context.config.EMAIL_DAILY_MAX,
          unit: 'day',
        },
        context.now,
      );
      const answer = await context.emailProvider.send({
        to,
        ...email,
        idempotencyKey: `${idempotencyKey}:${index}`,
      });
      if (!answer.ok) reason = answer.error.code;
    } catch (error) {
      reason = error instanceof Error ? error.name : 'unknown';
    }
    if (reason === undefined) result.sent += 1;
    else {
      result.failed += 1;
      context.log.warn('email_failed', { reason });
    }
  }
  return result;
}

/** `YYYY-MM-DD` in UTC. */
export function utcDate(time: number | string): string {
  return new Date(time).toISOString().slice(0, 10);
}
