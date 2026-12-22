/**
 * Structured logs with no personal data: fields are redacted by name, and addresses, phone numbers
 * and six-digit codes are removed from any remaining text.
 */
import { hmacHex, hmacSha256 } from './hmac.ts';
import { normalizeRecipient } from './providers/recipient.ts';

const SECRET_NAMES =
  /email|phone|code|token|password|authorization|apikey|otp|hash|secret|recipient|cookie|^to$|^body$|^text$/i;

function scrub(value: string): string {
  return value
    .replace(/[^\s@"']+@[^\s@"']+\.[^\s@"']+/g, '[redacted]')
    .replace(/(?<![\w-])\+?\d{9,15}(?![\w-])/g, '[redacted]')
    .replace(/(?<![\w-])\d{6}(?![\w-])/g, '[redacted]');
}

export function redact(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return scrub(value);
  if (typeof value !== 'object' || value === null) return value;
  if (depth > 4) return '[truncated]';
  if (value instanceof Error) return { name: value.name };
  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1));
  return Object.fromEntries(
    Object.entries(value).map(([name, item]) => [
      name,
      SECRET_NAMES.test(name) ? '[redacted]' : redact(item, depth + 1),
    ]),
  );
}

export type Level = 'info' | 'warn' | 'error';

export interface Logger {
  info(event: string, fields?: Record<string, unknown>): void;
  warn(event: string, fields?: Record<string, unknown>): void;
  error(event: string, fields?: Record<string, unknown>): void;
}

export function createLogger(
  base: Record<string, unknown> = {},
  write: (line: string) => void = (line) => console.log(line),
): Logger {
  const log =
    (level: Level) =>
    (event: string, fields: Record<string, unknown> = {}) =>
      write(
        JSON.stringify({
          level,
          event: redact(event),
          ...(redact({ ...base, ...fields }) as object),
        }),
      );
  return { info: log('info'), warn: log('warn'), error: log('error') };
}

/**
 * Eight hex characters that identify an address across log lines without revealing it: a keyed
 * hash, so it cannot be reversed by trying known addresses without the pepper.
 */
export async function addressTag(pepper: string, address: string): Promise<string> {
  const key = await hmacSha256(pepper, 'log');
  return (await hmacHex(key, normalizeRecipient(address))).slice(0, 8);
}

export function requestId(): string {
  return crypto.randomUUID();
}
