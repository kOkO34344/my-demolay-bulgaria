import { z } from 'zod';

import { personRefSchema } from './foundation';

/**
 * Usage contracts (M2g.1, written against `20260101960050_usage_read_rpcs.sql` and
 * `20260101960060_usage_user_detail.sql`): the zod schemas the shape check and the Supabase adapter
 * parse the usage RPCs with. The aggregates hold no IP, user id or session id.
 */
const localized = z.strictObject({ en: z.string(), bg: z.string() });
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const iso = z.string();
const count = z.number().int().nonnegative();
const device = z.enum(['phone', 'tablet', 'desktop', 'other']);

export const usageGeoSchema = z.strictObject({
  source: z.string(),
  version: z.string(),
  loadedAt: iso,
});

export const usageOverviewSchema = z.strictObject({
  from: day,
  to: day,
  includeMinors: z.boolean(),
  totals: z.strictObject({ logins: count, events: count, users: count }),
  series: z.array(z.strictObject({ day, users: count, logins: count })),
  topFeatures: z.array(z.strictObject({ key: z.string(), events: count, users: count })),
  topChapters: z.array(
    z.strictObject({
      chapterId: z.uuid().nullable(),
      chapterName: localized.nullable(),
      logins: count,
      users: count,
    }),
  ),
  topCities: z.array(
    z.strictObject({
      countryCode: z.string().nullable(),
      city: z.string().nullable(),
      logins: count,
      users: count,
    }),
  ),
  geo: usageGeoSchema.nullable(),
});

export const usageBreakdownSchema = z.strictObject({
  dimension: z.enum(['feature', 'chapter', 'city', 'country', 'device']),
  from: day,
  to: day,
  feature: z.string().nullable(),
  rows: z.array(
    z.strictObject({
      key: z.string().nullable(),
      featureKey: z.string().nullable(),
      chapterId: z.uuid().nullable(),
      chapterName: localized.nullable(),
      countryCode: z.string().nullable(),
      city: z.string().nullable(),
      deviceClass: device.nullable(),
      events: count,
      users: count,
      sessions: count,
    }),
  ),
});

export const usageSessionSchema = z.strictObject({
  startedAt: iso,
  lastSeenAt: iso,
  ip: z.string().nullable(),
  countryCode: z.string().nullable(),
  region: z.string().nullable(),
  city: z.string().nullable(),
  lat: z.number().nullable(),
  lon: z.number().nullable(),
  uaFamily: z.string().nullable(),
  deviceClass: device.nullable(),
  isMinor: z.boolean(),
  chapterId: z.uuid().nullable(),
});

export const usageUserDetailSchema = z.strictObject({
  member: personRefSchema,
  chapterId: z.uuid(),
  from: day,
  to: day,
  sessions: z.array(usageSessionSchema),
  features: z.array(z.strictObject({ key: z.string(), events: count })),
  lastSeenAt: iso.nullable(),
});

export const usageRecentSessionsSchema = z.strictObject({
  items: z.array(usageSessionSchema.extend({ member: personRefSchema })),
  nextBefore: iso.nullable(),
});

/** `service_usage_record_session` (the usage-session edge function). */
export const usageSessionIdSchema = z.strictObject({ sessionId: z.uuid() });
