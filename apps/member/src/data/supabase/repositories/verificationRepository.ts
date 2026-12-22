import { verificationDecisionSchema, verificationListSchema } from '@db/contracts/accounts';

import { NotFoundError } from '@/data/errors';
import type { VerificationRepository } from '@/data/repositories';
import type { VerificationRequestView } from '@/domain';

import { isUuid } from '../dto';
import { callRpc, type SupabaseDeps } from '../rpc';

/**
 * Supabase implementation of `VerificationRepository` (M4a.11). `verification_list` is audited by
 * SQL on every call (the hook never refetches on focus). The child check of SQL is
 * `{ found, inVerifierScope, personRef?, chapterId? }`; the app type has only the found-and-visible
 * case, so a child that is missing or outside the verifier's scope is `null` (the screen says
 * "child not found" for both; distinct messages are a recorded follow-up).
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
      const signed = await deps.signer.signPersonRefs(rows ?? []);
      return signed.map((row): VerificationRequestView => {
        const child = row.checks.child;
        return {
          ...row,
          checks: {
            ...row.checks,
            child:
              child && child.found && child.inVerifierScope && child.personRef && child.chapterId
                ? { ...child.personRef, chapterId: child.chapterId }
                : null,
          },
        } as unknown as VerificationRequestView;
      });
    },

    async decide(input) {
      if (!isUuid(input.userId)) throw new NotFoundError('member', input.userId);
      const dto = await callRpc(
        deps,
        'verification_decide',
        { p_user_id: input.userId, p_decision: input.decision, p_reason: input.reason },
        {
          audited: true,
          entity: { type: 'member', id: input.userId },
          contract: verificationDecisionSchema,
        },
      );
      return {
        userId: dto.userId,
        decision: dto.decision,
        displayName: dto.displayName,
      };
    },
  };
}
