/** Keyed hashes, constant-time comparison and unbiased random values (Web Crypto only). */
const encoder = new TextEncoder();

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function hmacSha256(
  key: string | Uint8Array,
  message: string,
): Promise<Uint8Array<ArrayBuffer>> {
  const raw = typeof key === 'string' ? encoder.encode(key) : new Uint8Array(key);
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    raw,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(message)));
}

export async function hmacHex(key: string | Uint8Array, message: string): Promise<string> {
  return toHex(await hmacSha256(key, message));
}

/**
 * The `p_subject` of `service_counter_take`: a keyed hash of the address, phone or IP, so neither
 * the counter table nor a dump of it can be reversed by enumeration.
 */
export async function counterKey(pepper: string, kind: string, subject: string): Promise<string> {
  const key = await hmacSha256(pepper, 'counter');
  return hmacHex(key, `${kind}|${subject}`);
}

/** Compares without leaking, through timing, where two values differ. */
export function constantTimeEqual(a: string | Uint8Array, b: string | Uint8Array): boolean {
  const left = typeof a === 'string' ? encoder.encode(a) : a;
  const right = typeof b === 'string' ? encoder.encode(b) : b;
  const length = Math.max(left.length, right.length);
  let difference = left.length ^ right.length;
  for (let i = 0; i < length; i += 1) difference |= (left[i] ?? 0) ^ (right[i] ?? 0);
  return difference === 0;
}

/** `n` uniformly random digits (rejection sampling), leading zeros included. */
export function randomDigits(n: number): string {
  let out = '';
  const buffer = new Uint8Array(Math.max(n * 2, 16));
  while (out.length < n) {
    crypto.getRandomValues(buffer);
    for (const byte of buffer) {
      // 250 is the largest multiple of 10 below 256: higher bytes would bias the digits.
      if (byte < 250 && out.length < n) out += String(byte % 10);
    }
  }
  return out;
}

export async function sha256Hex(value: string): Promise<string> {
  return toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))));
}

/** `bytes` random bytes as unpadded base64url. */
export function randomToken(bytes = 32): string {
  const raw = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...raw))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
}
