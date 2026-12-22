/** Who is calling and the database clients. The service key never leaves the function. */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import type { Config } from '../core/config.ts';
import { EdgeError } from '../core/errors.ts';
import { constantTimeEqual } from '../core/hmac.ts';
import type { Env } from './env.ts';

/** The first of a plain variable and the `default` entry of the hosted platform's JSON map. */
function apiKey(env: Env, plain: string, map: string): string {
  const direct = env[plain];
  if (direct) return direct;
  try {
    const value = (JSON.parse(env[map] ?? '') as Record<string, unknown>).default;
    if (typeof value === 'string') return value;
  } catch {
    // Neither is set.
  }
  throw new EdgeError('edgeErrors.errors.notConfigured', 503);
}

function url(env: Env): string {
  if (!env.SUPABASE_URL) throw new EdgeError('edgeErrors.errors.notConfigured', 503);
  return env.SUPABASE_URL;
}

const SERVER_AUTH = { persistSession: false, autoRefreshToken: false };

/** Bypasses RLS: only for what no person may do. */
export function serviceClient(env: Env = Deno.env.toObject()): SupabaseClient {
  return createClient(url(env), apiKey(env, 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEYS'), {
    auth: SERVER_AUTH,
  });
}

function bearer(req: Request): string | null {
  return /^Bearer\s+(\S+)$/i.exec(req.headers.get('authorization') ?? '')?.[1] ?? null;
}

/** Acts as the caller, so RLS, authorization and the audit actor are the real person. */
export function userClient(req: Request, env: Env = Deno.env.toObject()): SupabaseClient {
  const jwt = bearer(req);
  if (!jwt) throw new EdgeError('edgeErrors.errors.unauthorized', 401);
  return createClient(url(env), apiKey(env, 'SUPABASE_ANON_KEY', 'SUPABASE_PUBLISHABLE_KEYS'), {
    auth: SERVER_AUTH,
    global: { headers: { Authorization: `Bearer ${jwt}` } },
  });
}

/**
 * The client address from the one header a caller cannot forge (`CLIENT_IP_HEADER`, else
 * `cf-connecting-ip`), or null. There is no shared "unknown" bucket: callers skip the per-IP limit.
 * A list, as in `x-forwarded-for`, is read from the right: the left is whatever the caller sent.
 */
export function clientIp(req: Request, env: Env = Deno.env.toObject()): string | null {
  const name = env.CLIENT_IP_HEADER?.trim() || 'cf-connecting-ip';
  const value = req.headers.get(name)?.split(',').at(-1)?.trim();
  return value && /^[0-9a-fA-F.:]{2,45}$/.test(value) ? value : null;
}

export type ClaimsVerifier = (jwt: string) => Promise<{ sub?: unknown; role?: unknown } | null>;

/** Verifies the signature in code (decision 5); the platform check is off. */
export function claimsVerifier(env: Env = Deno.env.toObject()): ClaimsVerifier {
  return async (jwt) => {
    const client = createClient(
      url(env),
      apiKey(env, 'SUPABASE_ANON_KEY', 'SUPABASE_PUBLISHABLE_KEYS'),
      { auth: SERVER_AUTH },
    );
    const { data, error } = await client.auth.getClaims(jwt);
    return error || !data ? null : data.claims;
  };
}

export async function requireUser(
  req: Request,
  verify: ClaimsVerifier = claimsVerifier(),
): Promise<{ userId: string; jwt: string }> {
  const unauthorized = new EdgeError('edgeErrors.errors.unauthorized', 401);
  const jwt = bearer(req);
  if (!jwt) throw unauthorized;
  const claims = await verify(jwt).catch(() => null);
  // The anon key is a valid token too, but it is not a person.
  if (!claims || claims.role !== 'authenticated' || typeof claims.sub !== 'string') {
    throw unauthorized;
  }
  return { userId: claims.sub, jwt };
}

function matches(given: string | null, expected: string | undefined): boolean {
  return expected !== undefined && given !== null && constantTimeEqual(given, expected);
}

export function hasCronKey(
  req: Request,
  config: Pick<Config, 'CRON_SECRET' | 'SCHEDULER_KEY'>,
  options: { allowScheduler?: boolean } = {},
): boolean {
  const given = req.headers.get('x-dm-cron-key');
  const cron = matches(given, config.CRON_SECRET);
  const scheduler = options.allowScheduler === true && matches(given, config.SCHEDULER_KEY);
  return cron || scheduler;
}

/** `allowScheduler` is for `send-outbox` and `scheduled` only (decision 35). */
export function requireCronKey(
  req: Request,
  config: Pick<Config, 'CRON_SECRET' | 'SCHEDULER_KEY'>,
  options: { allowScheduler?: boolean } = {},
): void {
  if (!hasCronKey(req, config, options)) {
    throw new EdgeError('edgeErrors.errors.unauthorized', 401);
  }
}

export function requireSinkToken(req: Request, config: Pick<Config, 'SINK_VIEW_TOKEN'>): void {
  if (!matches(req.headers.get('x-dm-sink-token'), config.SINK_VIEW_TOKEN)) {
    throw new EdgeError('edgeErrors.errors.unauthorized', 401);
  }
}
