/**
 * Constants shared by the app and the database. The generator (supabase/tools/gen-db.ts) emits
 * every key into `app.limits` and `app.limit(key)` fails closed on a missing key, so SQL and TS
 * cannot drift. Pure TypeScript: no React, shared with the server.
 */
export const DB_LIMITS = {
  /** Minimum length of free-text justifications (role changes, status changes, special permissions). */
  MIN_REASON_LENGTH: 5,
  /** Minimum age to hold an account. */
  MIN_AGE: 14,
  /** Longest special assignment, in days. */
  SPECIAL_MAX_DAYS: 180,
  /** Smallest group an onboarding insight may report. */
  INSIGHTS_MIN_GROUP: 5,
  /** Broadcast notifications one sender may start per hour. */
  BROADCAST_PER_HOUR: 5,
  LIMIT_TITLE: 160,
  LIMIT_NOTE: 1000,
  EVENT_NOTE_MAX: 2000,
} as const;

export type DbLimitKey = keyof typeof DB_LIMITS;
