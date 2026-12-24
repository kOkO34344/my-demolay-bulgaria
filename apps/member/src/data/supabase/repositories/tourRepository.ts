import { tourKeysSchema } from '@db/contracts/tours';

import type { TourRepository } from '@/data/repositories';

import { callRpc, type SupabaseDeps } from '../rpc';

/**
 * Supabase implementation of `TourRepository` (M2g.10) over `tours_seen_mine`, `tours_mark_seen` and
 * `tours_reset_mine` (migration 20260101960310). Own rows only; the database holds the key allowlist.
 */
export function createSupabaseTourRepository(deps: SupabaseDeps): TourRepository {
  return {
    async seen() {
      return await callRpc(deps, 'tours_seen_mine', {}, { contract: tourKeysSchema });
    },

    async markSeen(keys) {
      return await callRpc(
        deps,
        'tours_mark_seen',
        { p_keys: [...keys] },
        { contract: tourKeysSchema },
      );
    },

    async reset() {
      await callRpc(deps, 'tours_reset_mine', {});
    },
  };
}
