/** Verification of Standard Webhooks signatures (GoTrue auth hooks). */
import { constantTimeEqual, hmacSha256 } from './hmac.ts';

export interface WebhookInput {
  /** The hook secret, `v1,whsec_<base64>` (the prefix is optional). */
  secret: string;
  headers: { get(name: string): string | null };
  /** The raw body exactly as received. */
  body: string;
  now?: () => Date;
  toleranceSeconds?: number;
}

export type WebhookResult =
  | { ok: true; id: string }
  | { ok: false; reason: 'missing_header' | 'stale' | 'bad_secret' | 'bad_signature' };

function decodeBase64(value: string): Uint8Array<ArrayBuffer> | null {
  try {
    return Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

export async function verifyWebhook(input: WebhookInput): Promise<WebhookResult> {
  const id = input.headers.get('webhook-id');
  const timestamp = input.headers.get('webhook-timestamp');
  const signatures = input.headers.get('webhook-signature');
  if (!id || !timestamp || !signatures) return { ok: false, reason: 'missing_header' };

  const seconds = /^\d+$/.test(timestamp) ? Number(timestamp) : Number.NaN;
  const now = (input.now?.() ?? new Date()).getTime() / 1000;
  if (!(Math.abs(now - seconds) <= (input.toleranceSeconds ?? 300))) {
    return { ok: false, reason: 'stale' };
  }

  const key = decodeBase64(input.secret.replace(/^v1,/, '').replace(/^whsec_/, ''));
  if (!key || key.length === 0) return { ok: false, reason: 'bad_secret' };
  const expected = await hmacSha256(key, `${id}.${timestamp}.${input.body}`);

  let matched = false;
  for (const entry of signatures.split(' ')) {
    const [version, value] = entry.split(',', 2);
    if (version !== 'v1' || !value) continue;
    const given = decodeBase64(value);
    if (given && constantTimeEqual(given, expected)) matched = true;
  }
  return matched ? { ok: true, id } : { ok: false, reason: 'bad_signature' };
}
