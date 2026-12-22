/**
 * What the two GoTrue auth hooks (`send-email`, `send-sms`) share: the signature check, the answer
 * shapes and the two database calls. Pure: the database is an injected `rpc` function.
 */
import { counterKey } from './hmac.ts';
import { normalizeLanguage, type Language } from './locale.ts';
import type { Logger } from './log.ts';
import { verifyWebhook } from './webhook.ts';

/** GoTrue forwards `message` to the app verbatim, so it is always an i18n key (verified fact 2). */
export const HOOK_KEYS = {
  unauthorized: 'edgeErrors.errors.unauthorized',
  invalidRequest: 'edgeErrors.errors.invalidRequest',
  deliveryFailed: 'edgeErrors.errors.deliveryFailed',
  rateLimited: 'edgeErrors.errors.rateLimited',
  smsBudget: 'edgeErrors.errors.smsBudget',
} as const;

/** The hook refuses the call. `status` is the HTTP status of the answer (see `hookError`). */
export class HookRefusal extends Error {
  readonly httpCode: number;
  readonly key: string;
  readonly status: number;

  constructor(httpCode: number, key: string, status = 200) {
    super(key);
    this.name = 'HookRefusal';
    this.httpCode = httpCode;
    this.key = key;
    this.status = status;
  }
}

/**
 * GoTrue reads an `error` only from an answer with status 200 and passes `http_code` and `message`
 * on to the caller. Only a bad signature is answered with a 401 status.
 */
export function hookError(httpCode: number, key: string, status = 200): Response {
  return Response.json({ error: { http_code: httpCode, message: key } }, { status });
}

/** Runs a hook: `{}` when it succeeds, GoTrue's error shape otherwise. Never leaks an error text. */
export async function runHook(log: Logger, work: () => Promise<void>): Promise<Response> {
  try {
    await work();
    return Response.json({});
  } catch (error) {
    if (error instanceof HookRefusal) {
      log.warn('hook_refused', { reason: error.key, status: error.httpCode });
      return hookError(error.httpCode, error.key, error.status);
    }
    log.error('hook_failed', { error: error instanceof Error ? error.name : 'unknown' });
    return hookError(503, HOOK_KEYS.deliveryFailed);
  }
}

export interface Parser<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false };
}

export interface HookInput<T> {
  secret: string | undefined;
  headers: { get(name: string): string | null };
  /** The body exactly as received. */
  body: string;
  schema: Parser<T>;
  now?: (() => Date) | undefined;
}

/** Verifies the signature and only then reads the payload. `id` is the `webhook-id`. */
export async function readHook<T>(input: HookInput<T>): Promise<{ id: string; payload: T }> {
  if (!input.secret) throw new Error('hook secret is not set');
  const verified = await verifyWebhook({
    secret: input.secret,
    headers: input.headers,
    body: input.body,
    ...(input.now && { now: input.now }),
  });
  if (!verified.ok) throw new HookRefusal(401, HOOK_KEYS.unauthorized, 401);
  const invalid = new HookRefusal(422, HOOK_KEYS.invalidRequest);
  let json: unknown;
  try {
    json = JSON.parse(input.body);
  } catch {
    throw invalid;
  }
  const parsed = input.schema.safeParse(json);
  if (!parsed.success) throw invalid;
  return { id: verified.id, payload: parsed.data };
}

/** `serviceClient().rpc`. */
export type Rpc = (
  name: string,
  args: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: unknown }>;

/** The member's language. A failed lookup must not block a password reset: Bulgarian then. */
export async function memberLanguage(rpc: Rpc, userId: string, log: Logger): Promise<Language> {
  try {
    const { data, error } = await rpc('service_member_language', { p_user_id: userId });
    if (!error) return normalizeLanguage(data);
  } catch {
    // Reported below.
  }
  log.warn('language_lookup_failed');
  return normalizeLanguage(undefined);
}

export interface Budget {
  /** The counter's name. It is also the `kind` of the keyed subject. */
  kind: string;
  /** An address or number in the one spelling all functions use, or `all`. */
  subject: string;
  max: number;
  unit: 'hour' | 'day';
}

/** One hit on a budget; false when it is spent. A failed call throws, so nothing is sent. */
export async function takeBudget(rpc: Rpc, pepper: string, budget: Budget): Promise<boolean> {
  const { data, error } = await rpc('service_counter_take', {
    p_kind: budget.kind,
    p_subject: await counterKey(pepper, budget.kind, budget.subject),
    p_max: budget.max,
    p_unit: budget.unit,
  });
  if (error) throw new Error('service_counter_take failed');
  return (data as { allowed?: unknown } | null)?.allowed === true;
}
