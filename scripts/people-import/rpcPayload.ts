import type { PersonPayload } from './types.ts';

const camel = (key: string): string =>
  key.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());

function camelKeys(value: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).map(([key, v]) => [camel(key), v]));
}

/**
 * One person as `service_person_import` reads it: the first level of `core` and `restricted` in camelCase
 * (`import_key` becomes `importKey`, `needs_chapter` becomes `needsChapter`). Nested entries, the ledger row and
 * the unmapped CSV headers (`extraColumns`) are sent as they are. The source hash is computed before this step.
 */
export function toRpcPerson(payload: PersonPayload): Record<string, unknown> {
  return {
    core: camelKeys(payload.core),
    restricted: camelKeys(payload.restricted),
    extraColumns: payload.extraColumns,
    sourceHash: payload.sourceHash,
    ...(payload.ledger ? { ledger: payload.ledger } : {}),
  };
}
