import { consentStatusSchema, parentRenewResultSchema } from '@db/contracts/legal';

import { NotFoundError } from '@/data/errors';
import type { LegalRepository } from '@/data/repositories';
import { isUuid } from '@/data/supabase/dto';

import { callRpc, type SupabaseDeps } from '../rpc';

/**
 * Supabase implementation of `LegalRepository` (M2i.4) over `consent_status`,
 * `consent_accept_current` and `parent_consent_renew` (migrations 980110 and 980120). The database
 * returns ids and version strings only; the gate itself is in the app (the database never locks a
 * stale account).
 */
export function createSupabaseLegalRepository(deps: SupabaseDeps): LegalRepository {
  return {
    async consentStatus() {
      return callRpc(deps, 'consent_status', {}, { contract: consentStatusSchema });
    },

    async acceptCurrent(input) {
      return callRpc(
        deps,
        'consent_accept_current',
        { p_kinds: input.kinds, ...(input.photo === undefined ? {} : { p_photo: input.photo }) },
        { audited: true, contract: consentStatusSchema },
      );
    },

    async parentRenew(input) {
      if (!isUuid(input.childId)) throw new NotFoundError('member', input.childId);
      return callRpc(
        deps,
        'parent_consent_renew',
        {
          p_child_id: input.childId,
          ...(input.photo === undefined ? {} : { p_photo: input.photo }),
        },
        {
          audited: true,
          entity: { type: 'member', id: input.childId },
          contract: parentRenewResultSchema,
        },
      );
    },
  };
}
