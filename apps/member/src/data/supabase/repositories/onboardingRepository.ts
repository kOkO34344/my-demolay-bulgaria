import { audienceInsightsSchema, onboardingStatusSchema } from '@db/contracts/accounts';

import { isUuid } from '@/data/supabase/dto';
import { NotFoundError } from '@/data/errors';
import type { OnboardingRepository } from '@/data/repositories';
import type { AudienceInsights, OnboardingStatus } from '@/domain';

import { callRpc, type SupabaseDeps } from '../rpc';

/** The status as the database returns it; a person who never answered has `answers: null`. */
function toStatus(dto: {
  answers: { interests: string[]; availability: string[]; helpOffers: string[] } | null;
}): OnboardingStatus {
  return {
    ...dto,
    answers: dto.answers ?? { interests: [], availability: [], helpOffers: [] },
  } as unknown as OnboardingStatus;
}

/**
 * Supabase implementation of `OnboardingRepository`. M4a.3 wrote `mine` (the onboarding gate reads
 * it on every page); `submit`, `skip` and `insights` are M4a.11's. The k rule (logic bug 7) is
 * applied by SQL: the counts arrive as `number | null` with `suppressed` and `minGroupSize`.
 */
export function createSupabaseOnboardingRepository(deps: SupabaseDeps): OnboardingRepository {
  return {
    async mine() {
      return toStatus(
        await callRpc(deps, 'onboarding_mine', {}, { contract: onboardingStatusSchema }),
      );
    },

    async submit(answers) {
      const dto = await callRpc(
        deps,
        'onboarding_submit',
        {
          p_interests: answers.interests,
          p_availability: answers.availability,
          p_help_offers: answers.helpOffers,
        },
        { contract: onboardingStatusSchema },
      );
      return toStatus(dto);
    },

    async skip() {
      return toStatus(
        await callRpc(deps, 'onboarding_skip', {}, { contract: onboardingStatusSchema }),
      );
    },

    async insights(query) {
      if (query.chapterId !== null && !isUuid(query.chapterId)) {
        throw new NotFoundError('chapter', query.chapterId);
      }
      const dto = await callRpc(
        deps,
        'onboarding_insights',
        { p_chapter_id: query.chapterId },
        {
          entity: query.chapterId ? { type: 'chapter', id: query.chapterId } : undefined,
          contract: audienceInsightsSchema,
        },
      );
      return dto as unknown as AudienceInsights;
    },
  };
}
