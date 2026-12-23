/**
 * `POST send-outbox`, called by the scheduler every minute and for the digests. Only the cron or the
 * scheduler key gets as far as the database.
 */
import { sendOutboxRequestSchema, type SendOutboxResponse } from '../../contracts/functions.ts';
import type { OutboxClaimRow, OutboxDigestRow, ServiceCounter } from '../../contracts/services.ts';
import type { Config } from '../_shared/core/config.ts';
import { EdgeError } from '../_shared/core/errors.ts';
import type { EmailProvider } from '../_shared/core/providers/types.ts';
import { requireCronKey } from '../_shared/deno/clients.ts';
import { allowedOrigins, loadConfig, type Env } from '../_shared/deno/env.ts';
import { handle } from '../_shared/deno/serve.ts';
import { runOutbox, type WorkerDeps } from './worker.ts';

/** The part of the service client this function uses. */
export interface Database {
  rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>;
}

export interface Services {
  database: Database;
  emailProvider: EmailProvider;
}

function databaseDeps(
  database: Database,
  worker: string,
): Pick<WorkerDeps, 'claim' | 'claimDigests' | 'complete' | 'counter'> {
  async function call<T>(name: string, args: Record<string, unknown>): Promise<T> {
    const { data, error } = await database.rpc(name, args);
    // `handle` maps a PostgREST error to the envelope without its text.
    if (error) throw error;
    return data as T;
  }
  return {
    claim: (limit) => call<OutboxClaimRow[]>('outbox_claim', { p_limit: limit, p_worker: worker }),
    claimDigests: (period, limitUsers, retryOnly) =>
      call<OutboxDigestRow[]>('outbox_claim_digests', {
        p_period: period,
        p_limit_users: limitUsers,
        p_worker: worker,
        p_retry_only: retryOnly,
      }),
    async complete(ids, outcome, options = {}) {
      await call('outbox_complete', {
        p_ids: ids,
        p_outcome: outcome,
        ...(options.error && { p_error: options.error }),
        ...(options.providerId && { p_provider_id: options.providerId }),
        ...(options.retryAt && { p_retry_at: options.retryAt }),
      });
    },
    counter: (kind, subject, max) =>
      call<ServiceCounter>('service_counter_take', {
        p_kind: kind,
        p_subject: subject,
        p_max: max,
        p_unit: 'day',
      }),
  };
}

export function sendOutboxHandler(
  env: Env,
  connect: (config: Config) => Services,
  write?: (line: string) => void,
  clock: () => number = Date.now,
  pause: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
) {
  return handle(
    {
      name: 'send-outbox',
      methods: ['POST'],
      origins: allowedOrigins(env),
      ...(write && { write }),
    },
    async ({ req, requestId, rawBody, log }) => {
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
      const request = sendOutboxRequestSchema.safeParse(json);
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
      const result: SendOutboxResponse = await runOutbox(
        {
          ...databaseDeps(services.database, requestId),
          emailProvider: services.emailProvider,
          clock,
          pause,
          log,
        },
        { ...config, CODE_HMAC_PEPPER: pepper },
        request.data,
      );
      log.info('outbox_run', { mode: request.data.mode, ...result });
      return result;
    },
  );
}
