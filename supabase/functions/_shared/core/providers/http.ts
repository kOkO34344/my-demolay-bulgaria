/** What the two REST adapters share. */
import { isTransientStatus } from '../retry.ts';
import type { Fetch, SendError, SendResult } from './types.ts';

export interface HttpDeps {
  fetch: Fetch;
  /** A hook has five seconds in all, so a slow provider is given up on before that. */
  timeoutMs?: number;
}

/** Only letters, digits, `_` and `-`, so a provider's text can never carry personal data. */
function shortCode(value: unknown): string | undefined {
  return typeof value === 'string' && /^[\w-]{1,60}$/.test(value) ? value : undefined;
}

export async function postJsonResult(
  deps: HttpDeps,
  url: string,
  init: RequestInit,
  read: (body: Record<string, unknown>) => { id?: unknown; code?: unknown },
): Promise<SendResult> {
  let response: Response;
  try {
    response = await deps.fetch(url, {
      ...init,
      signal: AbortSignal.timeout(deps.timeoutMs ?? 4000),
    });
  } catch {
    return { ok: false, error: { class: 'transient', code: 'network' } };
  }
  let body: Record<string, unknown> = {};
  try {
    const parsed: unknown = await response.json();
    if (typeof parsed === 'object' && parsed !== null) body = parsed as Record<string, unknown>;
  } catch {
    // An empty or non-JSON answer is judged by its status alone.
  }
  const { id, code } = read(body);
  if (response.ok) {
    return { ok: true, ...(typeof id === 'string' && { providerId: id }) };
  }
  const error: SendError = {
    class: isTransientStatus(response.status) ? 'transient' : 'permanent',
    code: shortCode(code) ?? `http_${response.status}`,
  };
  const retryAfter = Number(response.headers.get('retry-after') ?? Number.NaN);
  if (Number.isFinite(retryAfter) && retryAfter >= 0) error.retryAfterSeconds = retryAfter;
  // A rejected key, a blocked sender or an exhausted quota: nothing is wrong with the message.
  if ([401, 403, 429].includes(response.status)) error.senderFault = true;
  return { ok: false, error };
}
