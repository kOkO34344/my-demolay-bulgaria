import type {
  ID,
  ISODateTime,
  UsageBreakdown,
  UsageDimension,
  UsageEvent,
  UsageOverview,
  UsageRange,
  UsageRecentSessions,
  UsageUserDetail,
} from '@/domain';

/**
 * Usage analytics (M2g.1, M2g.4). The reads need analytics.read (aggregates) or analytics.user.read
 * (per-person views with the full IP address, each read audited as `usage.user_viewed`). The client
 * side records one session after sign-in and small batches of route id codes; nothing is stored on
 * the device.
 */
export interface UsageRepository {
  /**
   * POST /rpc/usage_overview — totals, the daily series and the top features, chapters and cities.
   * @throws ForbiddenError without analytics.read; ValidationError for a range over 400 days.
   */
  overview(range: UsageRange): Promise<UsageOverview>;

  /**
   * POST /rpc/usage_breakdown — one dimension over the range (the events of `feature`, when given).
   * @throws ForbiddenError without analytics.read; ValidationError for a bad range or dimension.
   */
  breakdown(dimension: UsageDimension, range: UsageRange, feature?: string): Promise<UsageBreakdown>;

  /**
   * POST /rpc/usage_user_detail — one person's sign-ins (full IP), features and last visit. Audited.
   * @throws ForbiddenError without analytics.user.read; NotFoundError for an unknown member.
   */
  userDetail(userId: ID, range: Pick<UsageRange, 'from' | 'to'>): Promise<UsageUserDetail>;

  /**
   * POST /rpc/usage_recent_sessions — the newest sign-ins across people, at most 100. Audited.
   * @throws ForbiddenError without analytics.user.read.
   */
  recentSessions(limit?: number, before?: ISODateTime): Promise<UsageRecentSessions>;

  /**
   * Edge function `usage-session` — records this sign-in (the server reads the address). Called once
   * after sign-in; the caller ignores a failure.
   */
  startSession(): Promise<{ sessionId: ID }>;

  /**
   * POST /rpc/record_usage_events — up to 20 route id codes for the caller's own session; unknown
   * codes are dropped. Returns the number stored.
   */
  track(sessionId: ID, events: readonly UsageEvent[]): Promise<number>;
}
