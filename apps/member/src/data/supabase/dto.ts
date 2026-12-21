import type { ZodType } from 'zod';

import type { LocalizedText, PersonRef } from '@/domain';

/**
 * Parses an RPC result against its strict contract (supabase/contracts). A mismatch is logged with
 * `console.error('contract: <name>', issues)`, which fails every Playwright spec, and the value is
 * still returned: the contract check finds drift, it never changes behaviour. `rpc.ts` calls this
 * only when `env.contractCheck` is true (dev, tests and e2e builds; not in production).
 */
export function checkContract<T>(name: string, schema: ZodType<T>, value: unknown): void {
  const result = schema.safeParse(value);
  if (!result.success) console.error(`contract: ${name}`, result.error.issues);
}

/** An ISO timestamp from a Date, epoch milliseconds or an already formatted string. */
export function toIsoDateTime(value: Date | number | string): string {
  const date = value instanceof Date ? value : new Date(value);
  return date.toISOString();
}

export function localized(en: string, bg: string): LocalizedText {
  return { en, bg };
}

/** The database already returns the app's `PersonRef`; only the avatar path is signed later. */
export function toPersonRef(dto: {
  id: string;
  displayName: LocalizedText;
  avatarUrl: string | null;
}): PersonRef {
  return { id: dto.id, displayName: dto.displayName, avatarUrl: dto.avatarUrl };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True for a canonical UUID. Adapters check ids that come from the URL before they call SQL. */
export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}
