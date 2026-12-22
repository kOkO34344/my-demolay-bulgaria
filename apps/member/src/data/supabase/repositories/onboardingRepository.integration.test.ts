/// <reference types="node" />
/**
 * M4a.11 integration test: onboarding and audience insights against the local full stack
 * (`npm run test:integration -- onboarding`). Counts under k = 5 arrive as `null`.
 */
import { afterAll, describe, expect, it } from 'vitest';

import { ForbiddenError } from '@/data/errors';

import { closeSignIns, signInPersona } from '../testing/stackSignIn';

const CH1 = 'c0a00000-0000-4000-8000-000000000001';

afterAll(() => closeSignIns());

describe('onboarding against the stack', () => {
  it('u-member submits answers and reads them back', async () => {
    const member = (await signInPersona('u-member')).repositories;
    const done = await member.onboarding.submit({
      interests: ['service'],
      availability: ['saturdays'],
      helpOffers: [],
    });
    expect(done.state).toBe('completed');
    expect(done.answers.interests).toEqual(['service']);
    expect((await member.onboarding.mine()).state).toBe('completed');
  });

  it('a questionnaire with nothing picked is a field error', async () => {
    const member = (await signInPersona('u-member')).repositories;
    const error = await member.onboarding
      .submit({ interests: [], availability: [], helpOffers: [] })
      .catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'validation' });
  });

  it('skip keeps a completed questionnaire', async () => {
    const member = (await signInPersona('u-member')).repositories;
    expect((await member.onboarding.skip()).state).toBe('completed');
  });

  it('chapter planners read insights; a small chapter shows no numbers, a member is refused', async () => {
    const advisor = (await signInPersona('u-advisor')).repositories;
    const insights = await advisor.onboarding.insights({ chapterId: CH1 });
    expect(insights.minGroupSize).toBe(5);
    for (const group of [insights.interests, insights.availability, insights.ageBands]) {
      for (const count of Object.values(group)) {
        expect(count === null || count >= 5).toBe(true);
      }
    }
    if (insights.suppressed) expect(insights.members).toBeNull();

    const member = (await signInPersona('u-member')).repositories;
    expect(
      await member.onboarding.insights({ chapterId: CH1 }).catch((e: unknown) => e),
    ).toBeInstanceOf(ForbiddenError);
  });
});
