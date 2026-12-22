import { onboardingStatusSchema } from '@db/contracts/accounts';

import { NotImplementedError } from '@/data/errors';
import type { OnboardingRepository } from '@/data/repositories';
import type { OnboardingStatus } from '@/domain';

import { callRpc, type SupabaseDeps } from '../rpc';

/**
 * Supabase implementation of `OnboardingRepository`. M4a.3 wrote `mine` (the onboarding gate reads
 * it on every page); `submit`, `skip` and `insights` are M4a.11's.
 */
export function createSupabaseOnboardingRepository(deps: SupabaseDeps): OnboardingRepository {
  return {
    async mine() {
      const dto = await callRpc(deps, 'onboarding_mine', {}, { contract: onboardingStatusSchema });
      return {
        ...dto,
        answers: dto.answers ?? { interests: [], availability: [], helpOffers: [] },
      } as unknown as OnboardingStatus;
    },

    submit: () => Promise.reject(new NotImplementedError('onboarding.submit')),
    skip: () => Promise.reject(new NotImplementedError('onboarding.skip')),
    insights: () => Promise.reject(new NotImplementedError('onboarding.insights')),
  };
}
