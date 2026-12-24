import {
  minorReviewDecisionSchema,
  minorReviewListSchema,
  parentConsentSchema,
  parentLinkSchema,
} from '@db/contracts/people';

import { NotFoundError } from '@/data/errors';
import type { MinorRepository } from '@/data/repositories';
import type { MinorReviewItem } from '@/domain/types/people';
import { currentRequestId, withRequestId } from '@/data/requestId';

import { isUuid } from '../dto';
import { toMinorReviewItem } from '../peopleDto';
import { callRpc, type SupabaseDeps } from '../rpc';

/**
 * Supabase implementation of `MinorRepository` (M2d.9). The three writes are audited and carry the
 * request id; the database checks `account.verify` over both chapters and answers `PT403`/`PT404`.
 */
export function createSupabaseMinorRepository(deps: SupabaseDeps): MinorRepository {
  const list = async () => {
    const rows = await callRpc(deps, 'minor_review_list', {}, { contract: minorReviewListSchema });
    return rows.map(toMinorReviewItem);
  };

  return {
    list,

    async decide(input) {
      // The ambient id is read before the first await and put back around the RPC.
      const requestId = currentRequestId();
      if (!isUuid(input.childId)) throw new NotFoundError('member', input.childId);
      const before = (await list()).find((item) => item.childId === input.childId);
      const send = () =>
        callRpc(
          deps,
          'minor_review_decide',
          {
            p_child_id: input.childId,
            p_decision: input.decision,
            p_reason: input.decision === 'reject' ? (input.reason ?? '').trim() : '',
          },
          {
            audited: true,
            entity: { type: 'member', id: input.childId },
            contract: minorReviewDecisionSchema,
          },
        );
      const dto = await (requestId ? withRequestId(requestId, send) : send());
      // SQL decides who may act; a row missing from the list after a success is not expected.
      const base: MinorReviewItem = before ?? {
        childId: input.childId,
        childName: { en: '', bg: '' },
        childChapterId: '',
        childAge: null,
        parentId: dto.parentId,
        parentName: null,
        parentChapterId: null,
        parentAccountExists: dto.parentId !== null,
        parentConsentGiven: false,
        parentEmailDomain: null,
        status: 'ready',
        submittedAt: '1970-01-01T00:00:00.000Z',
      };
      return {
        ...base,
        parentId: dto.parentId,
        status: dto.decision === 'approve' ? 'approved' : 'rejected',
      };
    },

    async linkParent(parentId, childId) {
      if (!isUuid(parentId)) throw new NotFoundError('member', parentId);
      if (!isUuid(childId)) throw new NotFoundError('member', childId);
      await callRpc(
        deps,
        'parent_link_add',
        { p_parent_id: parentId, p_child_id: childId },
        { audited: true, entity: { type: 'member', id: childId }, contract: parentLinkSchema },
      );
    },

    async giveParentConsent(childId) {
      if (!isUuid(childId)) throw new NotFoundError('member', childId);
      await callRpc(
        deps,
        'parent_consent_give',
        { p_child_id: childId },
        { audited: true, entity: { type: 'member', id: childId }, contract: parentConsentSchema },
      );
    },
  };
}
