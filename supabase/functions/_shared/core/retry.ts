/**
 * The outbox retry schedule. SQL (`outbox_complete`) holds the same four numbers; a test reads them
 * from the migration text so the two cannot drift.
 */
export const BACKOFF_MINUTES = [1, 5, 15, 60] as const;
export const MAX_ATTEMPTS = BACKOFF_MINUTES.length + 1;

/** The delay after the given attempt (1-based), or null when it was the last one. */
export function backoffMinutes(attempts: number): number | null {
  return BACKOFF_MINUTES[attempts - 1] ?? null;
}

/** Worth trying again: rate limited, or the provider's own failure. */
export function isTransientStatus(status: number): boolean {
  return status === 429 || status >= 500;
}
