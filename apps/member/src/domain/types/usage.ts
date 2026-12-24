import type { ID, ISODateTime, LocalizedText, PersonRef } from './common';

/**
 * Usage analytics (M2g.1, M2g.4). Sign-ins and feature use, read by the admins and system
 * administrators. Aggregates never carry an IP, a user id or a session id; the per-person views
 * (analytics.user.read) carry the full IP address and are audited.
 */

/** A calendar day in Sofia, `YYYY-MM-DD`. */
export type UsageDay = string;

export const USAGE_DIMENSIONS = ['feature', 'chapter', 'city', 'country', 'device'] as const;
export type UsageDimension = (typeof USAGE_DIMENSIONS)[number];

export const USAGE_DEVICE_CLASSES = ['phone', 'tablet', 'desktop', 'other'] as const;
export type UsageDeviceClass = (typeof USAGE_DEVICE_CLASSES)[number];

/** The longest period a usage read accepts, in days (SQL: internal.usage_check_range). */
export const USAGE_MAX_RANGE_DAYS = 400;
/** The most recent sign-ins one read returns (SQL: usage_recent_sessions). */
export const USAGE_RECENT_MAX = 100;

export interface UsageRange {
  from: UsageDay;
  to: UsageDay;
  /** Include members under 18 (default true). */
  includeMinors?: boolean;
}

export interface UsageGeoAttribution {
  source: string;
  version: string;
  loadedAt: ISODateTime;
}

export interface UsageOverview {
  from: UsageDay;
  to: UsageDay;
  includeMinors: boolean;
  totals: { logins: number; events: number; users: number };
  /** Active people and sign-ins per day, every day of the range. */
  series: Array<{ day: UsageDay; users: number; logins: number }>;
  topFeatures: Array<{ key: string; events: number; users: number }>;
  topChapters: Array<{
    chapterId: ID | null;
    chapterName: LocalizedText | null;
    logins: number;
    users: number;
  }>;
  topCities: Array<{
    countryCode: string | null;
    city: string | null;
    logins: number;
    users: number;
  }>;
  geo: UsageGeoAttribution | null;
}

export interface UsageBreakdownRow {
  key: string | null;
  featureKey: string | null;
  chapterId: ID | null;
  chapterName: LocalizedText | null;
  countryCode: string | null;
  city: string | null;
  deviceClass: UsageDeviceClass | null;
  events: number;
  users: number;
  sessions: number;
}

export interface UsageBreakdown {
  dimension: UsageDimension;
  from: UsageDay;
  to: UsageDay;
  feature: string | null;
  rows: UsageBreakdownRow[];
}

/** One sign-in, with the full IP address (per-person views only). */
export interface UsageSession {
  startedAt: ISODateTime;
  lastSeenAt: ISODateTime;
  ip: string | null;
  countryCode: string | null;
  region: string | null;
  city: string | null;
  lat: number | null;
  lon: number | null;
  uaFamily: string | null;
  deviceClass: UsageDeviceClass | null;
  isMinor: boolean;
  chapterId: ID | null;
}

export interface UsageUserDetail {
  member: PersonRef;
  chapterId: ID;
  from: UsageDay;
  to: UsageDay;
  sessions: UsageSession[];
  features: Array<{ key: string; events: number }>;
  lastSeenAt: ISODateTime | null;
}

export interface UsageRecentSession extends UsageSession {
  member: PersonRef;
}

export interface UsageRecentSessions {
  items: UsageRecentSession[];
  /** Pass as `before` for the next page; null on the last page. */
  nextBefore: ISODateTime | null;
}

/** What the app records: a route id or a named action, never a URL or free text. */
export interface UsageEvent {
  kind: 'page' | 'feature';
  key: string;
}
