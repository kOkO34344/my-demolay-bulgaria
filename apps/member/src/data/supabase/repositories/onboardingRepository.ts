import { audienceInsightsSchema, onboardingStatusSchema } from '@db/contracts/accounts';

import { isUuid } from '../dto';
import { NotFoundError } from '@/data/errors';
import type { OnboardingRepository } from '@/data/repositories';
import type { OnboardingStatus } from '@/domain';

import { callRpc, type SupabaseDeps } from '../rpc';

/** The status as the app wants it: `answers` is never null. */
function toStatus(dto: { answers: unknown }): OnboardingStatus {
  return {
    ...dto,
    answers: dto.answers ?? { interests: [], availability: [], helpOffers: [] },
  } as unknown as OnboardingStatus;
}

/**
 * Supabase implementation of `OnboardingRepository`. M4a.3 wrote `mine` (the onboarding gate reads
 * it on every page); `submit`, `skip` and `insights` are M4a.11's. Field errors of `submit` arrive
 * as `{ field: 'onboarding.errors.pickOne' }` from SQL; `insights` counts are `number | null`
 * (k-anonymity suppression is done by SQL).
 */
export function createSupabaseOnboardingRepository(deps: SupabaseDeps): OnboardingRepository {
  return {
    async mine() {
      return toStatus(
        await callRpc(deps, 'onboarding_mine', {}, { contract: onboardingStatusSchema }),
      );
    },

    async submit(answers) {
      return toStatus(
        await callRpc(
          deps,
          'onboarding_submit',
          {
            p_interests: answers.interests,
            p_availability: answers.availability,
            p_help_offers: answers.helpOffers,
          },
          { contract: onboardingStatusSchema },
        ),
      );
    },

    async skip() {
      return toStatus(
        await callRpc(deps, 'onboarding_skip', {}, { contract: onboardingStatusSchema }),
      );
    },

    async insights(query) {
      const args: Record<string, unknown> = {};
      if (query.chapterId) {
        if (!isUuid(query.chapterId)) throw new NotFoundError('chapter', query.chapterId);
        args.p_chapter_id = query.chapterId;
      }
      const dto = await callRpc(deps, 'onboarding_insights', args, {
        contract: audienceInsightsSchema,
      });
      return dto;
    },
  };
}
