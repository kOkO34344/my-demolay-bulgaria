import {
  usageBreakdownSchema,
  usageOverviewSchema,
  usageRecentSessionsSchema,
  usageSessionIdSchema,
  usageUserDetailSchema,
} from '@db/contracts/usage';

import type { UsageRepository } from '@/data/repositories';

import { invokeFunction } from '../functions';
import { callRpc, type SupabaseDeps } from '../rpc';

/**
 * Supabase implementation of `UsageRepository` (M2g.4) over the usage RPCs of migrations
 * 20260101960030 to 960060 and the `usage-session` edge function (M2g.7). The database decides who
 * reads what; the per-person reads write their own audit rows.
 */
export function createSupabaseUsageRepository(deps: SupabaseDeps): UsageRepository {
  return {
    async overview(range) {
      return await callRpc(
        deps,
        'usage_overview',
        { p_from: range.from, p_to: range.to, p_include_minors: range.includeMinors ?? true },
        { contract: usageOverviewSchema },
      );
    },

    async breakdown(dimension, range, feature) {
      return await callRpc(
        deps,
        'usage_breakdown',
        {
          p_dimension: dimension,
          p_from: range.from,
          p_to: range.to,
          p_feature: feature ?? null,
          p_include_minors: range.includeMinors ?? true,
        },
        { contract: usageBreakdownSchema },
      );
    },

    async userDetail(userId, range) {
      return await callRpc(
        deps,
        'usage_user_detail',
        { p_user: userId, p_from: range.from, p_to: range.to },
        { contract: usageUserDetailSchema },
      );
    },

    async recentSessions(limit, before) {
      return await callRpc(
        deps,
        'usage_recent_sessions',
        { p_limit: limit ?? 50, p_before: before ?? null },
        { contract: usageRecentSessionsSchema },
      );
    },

    async startSession() {
      return await invokeFunction(deps, 'usage-session', {}, usageSessionIdSchema);
    },

    async track(sessionId, events) {
      return await callRpc<number>(deps, 'record_usage_events', {
        p_session_id: sessionId,
        p_events: events.map((e) => ({ kind: e.kind, key: e.key })),
      });
    },
  };
}
