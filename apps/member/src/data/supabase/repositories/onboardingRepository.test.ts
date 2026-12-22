import { describe, expect, it } from 'vitest';

import { audienceInsightsSchema, onboardingStatusSchema } from '@db/contracts/accounts';

import { NotFoundError, ValidationError } from '@/data/errors';

import { createFakeSupabase, fail } from '../testing/fakeClient';
import { contractFixture, uuid } from '../testing/fixtures';
import { createSupabaseOnboardingRepository } from './onboardingRepository';

const status = (state: string, answers: unknown = null) =>
  contractFixture(onboardingStatusSchema, {
    state,
    ageBand: '14_17',
    memberType: 'active',
    answers,
    questions: {
      interests: { required: true },
      availability: { required: true },
      helpOffers: ['event_help'],
    },
  });

describe('onboarding', () => {
  it('submit sends the three arrays and returns the status', async () => {
    const answers = { interests: ['service'], availability: ['saturdays'], helpOffers: [] };
    const fake = createFakeSupabase({
      rpc: { onboarding_submit: status('completed', answers), onboarding_skip: status('skipped') },
    });
    const repo = createSupabaseOnboardingRepository(fake.deps);
    const done = await repo.submit({
      interests: ['service'],
      availability: ['saturdays'],
      helpOffers: [],
    });
    expect(done.state).toBe('completed');
    expect(fake.rpcCalls('onboarding_submit')[0]?.args).toEqual({
      p_interests: ['service'],
      p_availability: ['saturdays'],
      p_help_offers: [],
    });
    const skipped = await repo.skip();
    expect(skipped.state).toBe('skipped');
    expect(skipped.answers).toEqual({ interests: [], availability: [], helpOffers: [] });
  });

  it('submit field errors arrive as a ValidationError', async () => {
    const fake = createFakeSupabase({
      rpc: {
        onboarding_submit: fail({
          code: 'PT422',
          message: 'validation.invalid',
          details: JSON.stringify({ interests: 'onboarding.errors.pickOne' }),
          hint: null,
        }),
      },
    });
    const error = await createSupabaseOnboardingRepository(fake.deps)
      .submit({ interests: [], availability: [], helpOffers: [] })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ValidationError);
  });

  it('insights passes the chapter and keeps suppressed counts as null', async () => {
    const insights = contractFixture(audienceInsightsSchema, {
      chapterId: uuid(100),
      members: null,
      respondents: null,
      interests: { service: null },
      availability: {},
      ageBands: { '14_17': null, '18_20': null, '21_29': null, '30_plus': null },
      helpOffers: {},
      minGroupSize: 5,
      suppressed: true,
    });
    const fake = createFakeSupabase({ rpc: { onboarding_insights: insights } });
    const repo = createSupabaseOnboardingRepository(fake.deps);
    const result = await repo.insights({ chapterId: uuid(100) });
    expect(result).toMatchObject({ suppressed: true, members: null, minGroupSize: 5 });
    expect(fake.rpcCalls('onboarding_insights')[0]?.args).toEqual({ p_chapter_id: uuid(100) });
    await repo.insights({ chapterId: null });
    expect(fake.rpcCalls('onboarding_insights')[1]?.args).toEqual({});
    await expect(repo.insights({ chapterId: 'x' })).rejects.toBeInstanceOf(NotFoundError);
  });
});
