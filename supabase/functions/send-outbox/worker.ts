/**
 * The outbox loop: claim, render in the member's language, send, record the outcome. The database and
 * the provider are injected, so the loop is tested without either. SQL holds the lease and the retry
 * schedule; the idempotency key `outbox:<id>` stops a second send after a crash.
 */
import type { SendOutboxRequest, SendOutboxResponse } from '../../contracts/functions.ts';
import type {
  OutboxClaimRow,
  OutboxDigestRow,
  OutboxOutcome,
  ServiceCounter,
} from '../../contracts/services.ts';
import type { Config } from '../_shared/core/config.ts';
import { counterKey, sha256Hex } from '../_shared/core/hmac.ts';
import { normalizeLanguage } from '../_shared/core/locale.ts';
import type { Logger } from '../_shared/core/log.ts';
import {
  notificationTitle,
  renderDigestEmail,
  renderNotificationEmail,
} from '../_shared/core/notificationEmail.ts';
import type { EmailProvider, EmailResult, SendError } from '../_shared/core/providers/types.ts';
import type { RenderedEmail } from '../_shared/core/render.ts';

export const MAX_CLAIMS = 5;
export const TIME_BUDGET_MS = 20_000;
/** The digest cron runs once a day, so one call has to reach every member who is due. */
export const DIGEST_TIME_BUDGET_MS = 60_000;
export const DIGEST_CHUNK = 10;
export const DIGEST_MAX_CLAIMS = 30;
/** Resend allows a few requests a second, and every refusal costs a row one of its five attempts. */
export const RESEND_INTERVAL_MS = 600;
/**
 * How long mail waits when the sending side fails without saying for how long: a hiccup passes by
 * itself, a rejected password needs a person. Every probe takes one mail of the daily budget.
 */
export const SENDER_RETRY_SECONDS = { transient: 300, permanent: 3600 } as const;
export const MIN_HOLD_SECONDS = 60;

export interface CompleteOptions {
  error?: string;
  providerId?: string;
  retryAt?: string;
}

export interface WorkerDeps {
  claim(limit: number): Promise<OutboxClaimRow[]>;
  claimDigests(
    period: 'daily' | 'weekly',
    limitUsers: number,
    retryOnly: boolean,
  ): Promise<OutboxDigestRow[]>;
  complete(ids: string[], outcome: OutboxOutcome, options?: CompleteOptions): Promise<void>;
  /** `service_counter_take` with a day window. */
  counter(kind: string, subject: string, max: number): Promise<ServiceCounter>;
  emailProvider: EmailProvider;
  /** Milliseconds. */
  clock: () => number;
  pause(ms: number): Promise<void>;
  log: Logger;
}

export type WorkerConfig = Pick<
  Config,
  'appBaseUrl' | 'EMAIL_DAILY_MAX' | 'EMAIL_PROVIDER' | 'EMAIL_SYSTEM_RESERVE' | 'OUTBOX_BATCH'
> & { CODE_HMAC_PEPPER: string };

/** Null when there is room, else the time the daily budget resets. */
async function takeBudget(deps: WorkerDeps, config: WorkerConfig): Promise<string | null> {
  // The outbox's own lane first, so notification mail never uses the reserve for codes and hooks.
  const lanes = [
    ['email_day_outbox', config.EMAIL_DAILY_MAX - config.EMAIL_SYSTEM_RESERVE],
    ['email_day_total', config.EMAIL_DAILY_MAX],
  ] as const;
  for (const [kind, max] of lanes) {
    const subject = await counterKey(config.CODE_HMAC_PEPPER, kind, 'all');
    const taken = await deps.counter(kind, subject, max);
    if (!taken.allowed) return taken.resetsAt;
  }
  return null;
}

/** Why the run stops, and until when the unsent rows wait. */
interface Hold {
  error: string;
  retryAt: string;
}

function later(deps: WorkerDeps, seconds: number): string {
  return new Date(deps.clock() + seconds * 1000).toISOString();
}

/** Null when the failure concerns this message alone. */
function senderHold(deps: WorkerDeps, error: SendError): Hold | null {
  if (!error.senderFault && error.retryAfterSeconds === undefined) return null;
  const seconds = Math.max(
    error.retryAfterSeconds ?? SENDER_RETRY_SECONDS[error.class],
    MIN_HOLD_SECONDS,
  );
  return { error: error.code, retryAt: later(deps, seconds) };
}

/**
 * Sends one rendered message and records the outcome for all its outbox rows. A refusal of the
 * sending side (quota, credentials) costs the rows no attempt and is returned, so the run stops.
 */
async function deliver(
  deps: WorkerDeps,
  result: SendOutboxResponse,
  message: { ids: string[]; to: string; idempotencyKey: string; email: RenderedEmail },
  attempts: number,
): Promise<Hold | null> {
  const { ids, to, idempotencyKey, email } = message;
  let sent: EmailResult;
  try {
    sent = await deps.emailProvider.send({ to, idempotencyKey, ...email });
  } catch {
    sent = { ok: false, error: { class: 'transient', code: 'provider_error' } };
  }
  let outcome: OutboxOutcome = 'sent';
  let hold: Hold | null = null;
  if (sent.ok) {
    await deps.complete(ids, outcome, sent.providerId ? { providerId: sent.providerId } : {});
    result.sent += ids.length;
  } else if ((hold = senderHold(deps, sent.error))) {
    outcome = 'release';
    await deps.complete(ids, outcome, hold);
    if (sent.error.code === 'smtp_quota' || sent.error.retryAfterSeconds !== undefined) {
      result.capped = true;
    } else result.retried += ids.length;
    deps.log.error('email_provider_unavailable', { reason: hold.error });
  } else {
    outcome = sent.error.class;
    await deps.complete(ids, outcome, { error: sent.error.code });
    // SQL fails the row after its fifth attempt, so that one is not tried again.
    if (outcome === 'permanent' || attempts >= 5) result.failed += ids.length;
    else result.retried += ids.length;
  }
  for (const id of ids) deps.log.info('outbox_row', { id, outcome });
  return hold;
}

async function fail(deps: WorkerDeps, result: SendOutboxResponse, ids: string[]): Promise<void> {
  await deps.complete(ids, 'permanent', { error: 'no_template' });
  result.failed += ids.length;
  for (const id of ids) deps.log.warn('outbox_row', { id, outcome: 'no_template' });
}

async function release(deps: WorkerDeps, ids: string[], error: string, retryAt: string) {
  if (ids.length > 0) await deps.complete(ids, 'release', { error, retryAt });
}

/**
 * Puts off the due rows the run has not claimed yet, without spending an attempt, so that a stopped
 * sender is not probed once a minute.
 */
async function holdImmediate(deps: WorkerDeps, config: WorkerConfig, hold: Hold): Promise<void> {
  for (let claims = 0; claims < MAX_CLAIMS; claims += 1) {
    const rows = await deps.claim(config.OUTBOX_BATCH);
    if (rows.length === 0) return;
    await release(
      deps,
      rows.map((row) => row.id),
      hold.error,
      hold.retryAt,
    );
  }
}

/**
 * Marks the digests a stopped run never reached. The retry runs take only rows that an earlier run
 * touched, so an unclaimed member would otherwise wait for the next day or week.
 */
async function holdDigests(
  deps: WorkerDeps,
  period: 'daily' | 'weekly',
  hold: Hold,
): Promise<void> {
  for (let claims = 0; claims < DIGEST_MAX_CLAIMS; claims += 1) {
    const rows = await deps.claimDigests(period, DIGEST_CHUNK, false);
    if (rows.length === 0) return;
    await release(
      deps,
      rows.flatMap((row) => row.ids),
      hold.error,
      hold.retryAt,
    );
  }
}

/** Makes two sends to Resend start at least `RESEND_INTERVAL_MS` apart; the sink needs no pace. */
function paced(deps: WorkerDeps, config: WorkerConfig): EmailProvider {
  if (config.EMAIL_PROVIDER !== 'resend') return deps.emailProvider;
  let next = 0;
  return {
    async send(message) {
      const wait = next - deps.clock();
      if (wait > 0) await deps.pause(wait);
      next = deps.clock() + RESEND_INTERVAL_MS;
      return deps.emailProvider.send(message);
    },
  };
}

async function runImmediate(
  deps: WorkerDeps,
  config: WorkerConfig,
  result: SendOutboxResponse,
  limit: number,
): Promise<void> {
  const started = deps.clock();
  const outOfTime = () => deps.clock() - started >= TIME_BUDGET_MS;
  for (let claims = 0; claims < MAX_CLAIMS && result.claimed < limit && !outOfTime(); claims += 1) {
    const size = Math.min(config.OUTBOX_BATCH, limit - result.claimed);
    const rows = await deps.claim(size);
    result.claimed += rows.length;
    for (const [index, row] of rows.entries()) {
      const rest = () => rows.slice(index).map((r) => r.id);
      if (outOfTime()) {
        await release(deps, rest(), 'time_budget', new Date(deps.clock()).toISOString());
        return;
      }
      let email: RenderedEmail;
      try {
        email = renderNotificationEmail({
          key: row.key,
          params: row.params,
          category: row.category,
          language: normalizeLanguage(row.language),
          appBaseUrl: config.appBaseUrl,
        });
      } catch {
        await fail(deps, result, [row.id]);
        continue;
      }
      const resetsAt = await takeBudget(deps, config);
      if (resetsAt !== null) {
        await release(deps, rest(), 'daily_cap', resetsAt);
        result.capped = true;
        return;
      }
      const hold = await deliver(
        deps,
        result,
        { ids: [row.id], to: row.email, idempotencyKey: `outbox:${row.id}`, email },
        row.attempts,
      );
      if (hold) {
        await release(deps, rest().slice(1), hold.error, hold.retryAt);
        await holdImmediate(deps, config, hold);
        return;
      }
    }
    if (rows.length < size) return;
  }
}

async function runDigest(
  deps: WorkerDeps,
  config: WorkerConfig,
  result: SendOutboxResponse,
  period: 'daily' | 'weekly',
  limitUsers: number,
  retryOnly: boolean,
): Promise<void> {
  const started = deps.clock();
  let members = 0;
  // A retry run holds touched rows only; marking the others would send them before their period.
  const holdRest = async (hold: Hold) => {
    if (!retryOnly) await holdDigests(deps, period, hold);
  };
  for (let claims = 0; claims < DIGEST_MAX_CLAIMS && members < limitUsers; claims += 1) {
    // Checked between chunks only, so a claimed digest is not given back for lack of time.
    if (deps.clock() - started >= DIGEST_TIME_BUDGET_MS) {
      await holdRest({ error: 'time_budget', retryAt: later(deps, MIN_HOLD_SECONDS) });
      return;
    }
    const size = Math.min(DIGEST_CHUNK, limitUsers - members);
    const rows = await deps.claimDigests(period, size, retryOnly);
    if (rows.length === 0) return;
    members += rows.length;
    for (const row of rows) result.claimed += row.ids.length;

    for (const [index, row] of rows.entries()) {
      const language = normalizeLanguage(row.language);
      const broken: string[] = [];
      const items = row.items.filter((item) => {
        try {
          notificationTitle(item, language);
          return true;
        } catch {
          broken.push(item.id);
          return false;
        }
      });
      if (broken.length > 0) await fail(deps, result, broken);
      if (items.length === 0) continue;

      const ids = items.map((item) => item.id);
      const email = renderDigestEmail({
        items,
        language,
        period,
        appBaseUrl: config.appBaseUrl,
      });
      const resetsAt = await takeBudget(deps, config);
      if (resetsAt !== null) {
        const waiting = rows.slice(index + 1).flatMap((r) => r.ids);
        await release(deps, [...ids, ...waiting], 'daily_cap', resetsAt);
        result.capped = true;
        await holdRest({ error: 'daily_cap', retryAt: resetsAt });
        return;
      }
      // Named after its rows, so a retry of the same digest is not sent twice.
      const idempotencyKey = `outbox:digest:${(await sha256Hex(ids.join(','))).slice(0, 40)}`;
      const hold = await deliver(deps, result, { ids, to: row.email, idempotencyKey, email }, 0);
      if (hold) {
        const waiting = rows.slice(index + 1).flatMap((r) => r.ids);
        await release(deps, waiting, hold.error, hold.retryAt);
        await holdRest(hold);
        return;
      }
    }
  }
}

export async function runOutbox(
  deps: WorkerDeps,
  config: WorkerConfig,
  request: SendOutboxRequest,
): Promise<SendOutboxResponse> {
  const result: SendOutboxResponse = {
    claimed: 0,
    sent: 0,
    retried: 0,
    failed: 0,
    skipped: 0,
    capped: false,
  };
  const run = { ...deps, emailProvider: paced(deps, config) };
  if (request.mode === 'immediate') {
    const limit = request.limit ?? MAX_CLAIMS * config.OUTBOX_BATCH;
    await runImmediate(run, config, result, limit);
  } else {
    const limit = request.limit ?? DIGEST_MAX_CLAIMS * DIGEST_CHUNK;
    await runDigest(run, config, result, request.period, limit, request.retry ?? false);
  }
  return result;
}
