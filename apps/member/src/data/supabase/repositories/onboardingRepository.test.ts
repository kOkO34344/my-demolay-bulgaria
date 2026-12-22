import { afterEach, describe, expect, it, vi } from 'vitest';

import { audienceInsightsSchema, onboardingStatusSchema } from '@db/contracts/accounts';

import { ForbiddenError, NotFoundError, ValidationError } from '@/data/errors';

import { createFakeSupabase, fail } from '../testing/fakeClient';
import { CHAPTER_ID, contractFixture } from '../testing/fixtures';
import { createSupabaseOnboardingRepository } from './onboardingRepository';

afterEach(() => vi.restoreAllMocks());

const status = (overrides: Record<string, unknown> = {}) =>
  contractFixture(onboardingStatusSchema, {
    state: 'completed',
    ageBand: '12_17',
    memberType: 'active',
    answers: { interests: ['sports'], availability: ['saturdays'], helpOffers: [] },
    questions: { interests: { required: true } },
    ...overrides,
  });

describe('onboarding', () => {
  it('submit sends the three arrays and returns the status', async () => {
    const fake = createFakeSupabase({ rpc: { onboarding_submit: status() } });
    const result = await createSupabaseOnboardingRepository(fake.deps).submit({
      interests: ['sports'],
      availability: ['saturdays'],
      helpOffers: ['event_help'],
    });
    expect(fake.rpcCalls('onboarding_submit')[0]?.args).toEqual({
      p_interests: ['sports'],
      p_availability: ['saturdays'],
      p_help_offers: ['event_help'],
    });
    expect(result.state).toBe('completed');
  });

  it('maps the field errors of a refused submit', async () => {
    const fake = createFakeSupabase({
      rpc: {
        onboarding_submit: () =>
          fail({
            code: 'PT422',
            message: 'onboarding.errors.pickOne',
            details: JSON.stringify({ field: { interests: 'onboarding.errors.pickOne' } }),
            hint: null,
          }),
      },
    });
    const error = await createSupabaseOnboardingRepository(fake.deps)
      .submit({ interests: [], availability: [], helpOffers: [] })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ValidationError);
  });

  it('skip returns the status, with empty answers for a person who never answered', async () => {
    const fake = createFakeSupabase({
      rpc: { onboarding_skip: status({ state: 'skipped', answers: null }) },
    });
    const result = await createSupabaseOnboardingRepository(fake.deps).skip();
    expect(result.state).toBe('skipped');
    expect(result.answers).toEqual({ interests: [], availability: [], helpOffers: [] });
    expect(fake.rpcCalls('onboarding_skip')[0]?.args).toEqual({});
  });

  it('insights keeps nulls, suppressed and minGroupSize', async () => {
    const dto = contractFixture(audienceInsightsSchema, {
      chapterId: CHAPTER_ID,
      members: null,
      respondents: null,
      interests: { sports: null },
      availability: { saturdays: null },
      ageBands: { '12_17': null, '18_20': null, '21_29': null, '30_plus': null },
      helpOffers: { driving: null },
      minGroupSize: 5,
      suppressed: true,
    });
    const fake = createFakeSupabase({ rpc: { onboarding_insights: dto } });
    const result = await createSupabaseOnboardingRepository(fake.deps).insights({
      chapterId: CHAPTER_ID,
    });
    expect(fake.rpcCalls('onboarding_insights')[0]?.args).toEqual({ p_chapter_id: CHAPTER_ID });
    expect(result).toMatchObject({ suppressed: true, minGroupSize: 5, members: null });
    expect(result.interests.sports).toBeNull();
  });

  it('insights without a chapter is the national call; a malformed chapter is not found', async () => {
    const dto = contractFixture(audienceInsightsSchema, {
      chapterId: null,
      members: 9,
      respondents: 6,
      interests: {},
      availability: {},
      ageBands: { '12_17': 9, '18_20': null, '21_29': null, '30_plus': null },
      helpOffers: {},
      minGroupSize: 5,
      suppressed: false,
    });
    const fake = createFakeSupabase({ rpc: { onboarding_insights: dto } });
    const repo = createSupabaseOnboardingRepository(fake.deps);
    await repo.insights({ chapterId: null });
    expect(fake.rpcCalls('onboarding_insights')[0]?.args).toEqual({ p_chapter_id: null });
    await expect(repo.insights({ chapterId: 'ch-1' })).rejects.toBeInstanceOf(NotFoundError);
  });

  it('insights is refused without event.create', async () => {
    const fake = createFakeSupabase({
      rpc: {
        onboarding_insights: () =>
          fail({
            code: 'PT403',
            message: 'dbCore.errors.forbidden',
            details: null,
            hint: 'permission_denied',
          }),
      },
    });
    await expect(
      createSupabaseOnboardingRepository(fake.deps).insights({ chapterId: CHAPTER_ID }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});
