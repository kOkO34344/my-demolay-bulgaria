/**
 * Cloudflare Turnstile, the human check of sign-up (DECISIONS 2026-12-23). The browser solves the widget and sends
 * its token; the function asks Cloudflare's siteverify whether the token is good before it spends a code or an email.
 *
 * Modes (`humanCheckMode`):
 *  - TURNSTILE_SECRET_KEY set: the token is verified, in every environment, and `TURNSTILE_DISABLED` is ignored (a
 *    forgotten switch must not turn a working check off);
 *  - no secret, DM_ENV local or staging: skipped (local stacks and the e2e suites have no keys);
 *  - no secret, production: refused (fail closed, 503 notConfigured) unless TURNSTILE_DISABLED=true, the owner's explicit
 *    "launch before the keys exist" choice.
 * A token is never logged. Cloudflare errors that mean a wrong secret are the owner's problem (503), not the visitor's.
 */
import type { Config } from './config.ts';
import { EdgeError } from './errors.ts';
import type { Logger } from './log.ts';

export const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const TIMEOUT_MS = 5000;
const SECRET_ERRORS = new Set(['missing-input-secret', 'invalid-input-secret']);

export type HumanCheckMode = 'verify' | 'skip' | 'refuse';

export function humanCheckMode(
  config: Pick<Config, 'DM_ENV' | 'TURNSTILE_SECRET_KEY' | 'TURNSTILE_DISABLED'>,
): HumanCheckMode {
  if (config.TURNSTILE_SECRET_KEY) return 'verify';
  if (config.DM_ENV !== 'production') return 'skip';
  return config.TURNSTILE_DISABLED ? 'skip' : 'refuse';
}

export type Fetch = (input: string, init: RequestInit) => Promise<Response>;

interface Siteverify {
  success?: unknown;
  'error-codes'?: unknown;
}

/** Throws an EdgeError unless the visitor passed the check (or the mode skips it). */
export async function verifyHuman(
  config: Pick<Config, 'DM_ENV' | 'TURNSTILE_SECRET_KEY' | 'TURNSTILE_DISABLED'>,
  token: string | undefined,
  ip: string | null,
  log: Logger,
  fetchImpl: Fetch = fetch,
): Promise<void> {
  const mode = humanCheckMode(config);
  if (mode === 'skip') return;
  if (mode === 'refuse') {
    log.error('turnstile_not_configured');
    throw new EdgeError('edgeErrors.errors.notConfigured', 503);
  }
  if (!token) throw new EdgeError('edgeErrors.errors.humanCheckFailed', 403);

  const body = new URLSearchParams({
    secret: config.TURNSTILE_SECRET_KEY as string,
    response: token,
  });
  if (ip) body.set('remoteip', ip);
  let answer: Siteverify;
  try {
    const response = await fetchImpl(SITEVERIFY_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`status ${response.status}`);
    answer = (await response.json()) as Siteverify;
  } catch {
    // Cloudflare cannot be reached: fail closed, the visitor may try again.
    log.error('turnstile_unreachable');
    throw new EdgeError('edgeErrors.errors.serverError', 503);
  }
  if (answer.success === true) return;
  const codes = Array.isArray(answer['error-codes']) ? answer['error-codes'].map(String) : [];
  if (codes.some((code) => SECRET_ERRORS.has(code))) {
    log.error('turnstile_secret_refused');
    throw new EdgeError('edgeErrors.errors.notConfigured', 503);
  }
  log.warn('turnstile_refused', { reason: codes[0] ?? 'unknown' });
  throw new EdgeError('edgeErrors.errors.humanCheckFailed', 403);
}
