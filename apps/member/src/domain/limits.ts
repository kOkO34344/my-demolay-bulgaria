/**
 * Constants shared by the app and the database. The generator (supabase/tools/gen-db.ts) emits
 * every key into `app.limits` and `app.limit(key)` fails closed on a missing key, so SQL and TS
 * cannot drift. Pure TypeScript: no React, shared with the server.
 */
export const DB_LIMITS = {
  /** Minimum length of free-text justifications (role changes, status changes, special permissions). */
  MIN_REASON_LENGTH: 5,
  /** Minimum age to hold an account (owner, 2026-12-22: 12; was 14). */
  MIN_AGE: 12,
  /** Below this age a parent gives the consents (the Bulgarian digital age of consent). */
  PARENT_CONSENT_AGE: 14,
  /** From this age a person is an adult: no parent email, public posts need no adult approval. */
  ADULT_AGE: 18,
  /** At this age an active member becomes a senior, automatically (M2d). */
  SENIOR_AGE: 21,
  /** Longest special assignment, in days. */
  SPECIAL_MAX_DAYS: 180,
  /** Smallest group an onboarding insight may report. */
  INSIGHTS_MIN_GROUP: 5,
  /** Broadcast notifications one sender may start per hour. */
  BROADCAST_PER_HOUR: 5,
  LIMIT_TITLE: 160,
  LIMIT_NOTE: 1000,
  EVENT_NOTE_MAX: 2000,
  /** Events one member may add to the open calendar per hour (M2i). */
  EVENT_ADD_PER_HOUR: 5,
  /** Events one member may add per 24 hours (M2i). */
  EVENT_ADD_PER_DAY: 15,
  /** Upcoming member-added events one chapter may hold at a time (M2i). */
  EVENT_OPEN_UPCOMING_PER_CHAPTER: 100,
  /** A member-added event may start at most this many days ahead (M2i). */
  EVENT_ADD_MAX_DAYS_AHEAD: 548,
  /** A member-added event may start at most this many days in the past (M2i). */
  EVENT_ADD_MAX_DAYS_BACK: 1,
  /** Most rows one page of the dues member list returns (M2f). */
  DUES_PAGE_MAX: 50,
  /**
   * Member submissions to the library (M2g Decision 4), in MiB. They follow the Free Supabase plan
   * until the owner confirms another; never above the plan's per-file cap (50 MiB, M4a decision 37).
   */
  LIBRARY_DOC_MAX_MIB: 25,
  LIBRARY_IMAGE_MAX_MIB: 10,
  LIBRARY_VIDEO_MAX_MIB: 50,
} as const;

export type DbLimitKey = keyof typeof DB_LIMITS;
