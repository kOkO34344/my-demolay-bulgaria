import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { BACKOFF_MINUTES, backoffMinutes, isTransientStatus, MAX_ATTEMPTS } from './retry.ts';

const migrations = path.join(import.meta.dirname, '../../../migrations');

/** The body of the newest `outbox_complete`, if a migration defines it. */
function outboxComplete(): string | undefined {
  return readdirSync(migrations)
    .sort()
    .map((file) => readFileSync(path.join(migrations, file), 'utf8'))
    .map((sql) => /function\s+public\.outbox_complete\b[\s\S]*?\$(\w*)\$[\s\S]*?\$\1\$/i.exec(sql))
    .filter((match) => match !== null)
    .at(-1)?.[0];
}

describe('retry', () => {
  it('is 1, 5, 15 and 60 minutes over five attempts', () => {
    expect(BACKOFF_MINUTES).toEqual([1, 5, 15, 60]);
    expect(MAX_ATTEMPTS).toBe(5);
    expect([1, 2, 3, 4, 5].map(backoffMinutes)).toEqual([1, 5, 15, 60, null]);
  });

  // `outbox_complete` arrives with work item M4b.1; until then there is nothing to compare with.
  it.skipIf(!outboxComplete())('equals the schedule in the SQL migration', () => {
    const arrays = [...(outboxComplete() ?? '').matchAll(/(?:array\s*\[|'\{)([^\]}]*)/gi)].map(
      (match) => (match[1]?.match(/\d+/g) ?? []).map(Number),
    );
    expect(arrays).toContainEqual([...BACKOFF_MINUTES]);
  });

  it('retries only rate limits and server errors', () => {
    for (const status of [429, 500, 503]) expect(isTransientStatus(status)).toBe(true);
    for (const status of [200, 400, 401, 404, 422]) expect(isTransientStatus(status)).toBe(false);
  });
});
