/**
 * Signup codes: the HMAC hashes SQL stores and compares. A hash is bound to the address the code was
 * sent to, so a code for one address is worthless for another; the pepper exists only as a function
 * secret. The normalisation repeats `signup_start` exactly (`lower(btrim)` and `btrim`, which trims
 * spaces only), so the address hashed here is the address SQL stores.
 */
import { hmacSha256, toHex } from './hmac.ts';

function btrim(value: string): string {
  return value.replace(/^ +| +$/g, '');
}

export function normalizeEmail(value: string): string {
  return btrim(value).toLowerCase();
}

export function normalizePhone(value: string): string {
  return btrim(value);
}

export function emailCodeHash(pepper: string, email: string, code: string): Promise<Uint8Array> {
  return hmacSha256(pepper, `email-code|${normalizeEmail(email)}|${code}`);
}

export function phoneCodeHash(pepper: string, e164: string, code: string): Promise<Uint8Array> {
  return hmacSha256(pepper, `phone-code|${normalizePhone(e164)}|${code}`);
}

/** How PostgREST takes a `bytea` argument. */
export function toBytea(bytes: Uint8Array): string {
  return `\\x${toHex(bytes)}`;
}
