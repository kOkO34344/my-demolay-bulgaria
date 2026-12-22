import { verificationDecisionSchema, verificationListSchema } from '@db/contracts/accounts';

import { NotFoundError } from '@/data/errors';
import type { VerificationRepository } from '@/data/repositories';
import type { VerificationRequestView } from '@/domain';

import { isUuid } from '../dto';
import { callRpc, type SupabaseDeps } from '../rpc';

/**
 * Supabase implementation of `VerificationRepository` (M4a.11). `verification_list` is audited by
 * SQL on every call (it shows email, phone and birth date), so the hook does not refetch it on
 * window focus. A parent's child check is `{ found, inVerifierScope }`: the child's name and
 * chapter arrive only inside the verifier's scope (row S5).
 */
export function createSupabaseVerificationRepository(deps: SupabaseDeps): VerificationRepository {
  return {
    async list() {
      const rows = await callRpc(
        deps,
        'verification_list',
        {},
        { contract: verificationListSchema },
      );
      // Every person reference in the rows (inviter, DeM ID holder, child) gets a signed avatar.
      return deps.signer.signPersonRefs(rows as unknown as VerificationRequestView[]);
    },

    async decide(input) {
      if (!isUuid(input.userId)) throw new NotFoundError('member', input.userId);
      const dto = await callRpc(
        deps,
        'verification_decide',
        {
          p_user_id: input.userId,
          p_decision: input.decision,
          p_reason: input.decision === 'reject' ? input.reason.trim() : '',
        },
        {
          audited: true,
          entity: { type: 'member', id: input.userId },
          contract: verificationDecisionSchema,
        },
      );
      return dto;
    },
  };
}
