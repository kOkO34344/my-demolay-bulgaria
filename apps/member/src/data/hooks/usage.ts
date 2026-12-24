import { useQuery } from '@tanstack/react-query';

import { repositories } from '@/data/registry';
import type {
  ID,
  UsageBreakdown,
  UsageDimension,
  UsageOverview,
  UsageRange,
  UsageRecentSessions,
  UsageUserDetail,
} from '@/domain';

import { queryKeys } from './queryKeys';
import type { QueryOptions } from './utils';

/** Usage totals, series and tops for a range (analytics.read). Key: usage.overview(range) */
export function useUsageOverview(range: UsageRange, options?: QueryOptions<UsageOverview>) {
  return useQuery({
    queryKey: queryKeys.usage.overview(range),
    queryFn: () => repositories.usage.overview(range),
    ...options,
  });
}

/** One dimension over a range (analytics.read). Key: usage.breakdown(dimension, range, feature) */
export function useUsageBreakdown(
  dimension: UsageDimension,
  range: UsageRange,
  feature?: string | null,
  options?: QueryOptions<UsageBreakdown>,
) {
  return useQuery({
    queryKey: queryKeys.usage.breakdown(dimension, range, feature ?? null),
    queryFn: () => repositories.usage.breakdown(dimension, range, feature ?? undefined),
    ...options,
  });
}

/**
 * One person's usage with the full IP address (analytics.user.read). Every load writes an audit row,
 * so the result is never refetched on focus and stays fresh for the drawer's life.
 */
export function useUserUsage(
  userId: ID | null | undefined,
  range: Pick<UsageRange, 'from' | 'to'>,
  options?: QueryOptions<UsageUserDetail>,
) {
  return useQuery({
    queryKey: queryKeys.usage.user(userId ?? '', range.from, range.to),
    queryFn: () => repositories.usage.userDetail(userId as ID, range),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    ...options,
    enabled: Boolean(userId) && (options?.enabled ?? true),
  });
}

/** The newest sign-ins with address and city (analytics.user.read; audited on each load). */
export function useRecentSessions(limit = 50, options?: QueryOptions<UsageRecentSessions>) {
  return useQuery({
    queryKey: queryKeys.usage.recent(limit),
    queryFn: () => repositories.usage.recentSessions(limit),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    ...options,
  });
}
