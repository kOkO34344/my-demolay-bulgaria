import { describe, expect, it } from 'vitest';

import { ForbiddenError, ValidationError } from '@/data/errors';
import { db } from '@/data/store';

import { signInAs } from '../testing';
import { createMockOnboardingRepository } from './onboardingRepository';

const onboarding = createMockOnboardingRepository();

describe('mock onboarding repository', () => {
  it('has seeded answers for accounts already in use', async () => {
    signInAs('active_member');
    const status = await onboarding.mine();
    expect(status.state).toBe('completed');
    expect(status.memberType).toBe('active');
    expect(status.answers.interests.length).toBeGreaterThanOrEqual(2);
    expect(status.ageBand).not.toBeNull();
  });

  it('starts new accounts at "not started" with the questions for their type', async () => {
    const session = signInAs('parent');
    db.remove('onboarding', session.user.id);
    const status = await onboarding.mine();
    expect(status).toMatchObject({
      state: 'not_started',
      memberType: 'parent',
      answers: { interests: [], availability: [], helpOffers: [] },
    });
    expect(status.questions.interests).toBeNull();
    expect(status.questions.helpOffers).toContain('driving');
  });

  it('saves valid answers in catalogue order and completes the questionnaire', async () => {
    signInAs('active_member');
    const status = await onboarding.submit({
      interests: ['technology', 'sports', 'sports'],
      availability: ['saturdays'],
      helpOffers: ['photography'],
    });
    expect(status.state).toBe('completed');
    expect(status.answers.interests).toEqual(['sports', 'technology']);
  });

  it('rejects missing required answers and options not offered to the type', async () => {
    signInAs('active_member');
    const error = await onboarding
      .submit({ interests: [], availability: [], helpOffers: ['driving'] })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).fieldErrors).toEqual({
      interests: 'onboarding.errors.pickOne',
      availability: 'onboarding.errors.pickOne',
      helpOffers: 'validation.invalid',
    });
  });

  it('remembers "Later" without overwriting completed answers', async () => {
    const session = signInAs('active_member');
    db.remove('onboarding', session.user.id);
    expect((await onboarding.skip()).state).toBe('skipped');
    await onboarding.submit({ interests: ['social'], availability: ['sundays'], helpOffers: [] });
    expect((await onboarding.skip()).state).toBe('completed');
  });

  it('gives planners totals for their chapter, and nobody else', async () => {
    signInAs('chapter_chairman');
    const insights = await onboarding.insights({ chapterId: 'ch-1' });
    expect(insights.suppressed).toBe(false);
    expect(insights.minGroupSize).toBe(5);
    expect(insights.members).toBeGreaterThanOrEqual(5);
    expect(insights.respondents ?? 0).toBeLessThanOrEqual(insights.members ?? 0);
    // Every number shown is a group of at least k people (logic bug 7, row S6).
    const shown = [
      ...Object.values(insights.interests),
      ...Object.values(insights.availability),
      ...Object.values(insights.ageBands),
      ...Object.values(insights.helpOffers),
    ].filter((n): n is number => n !== null);
    expect(shown.every((n) => n >= 5)).toBe(true);
    expect(JSON.stringify(insights)).not.toMatch(/u-/);
    expect(
      await onboarding.insights({ chapterId: 'ch-2' }).catch((e: unknown) => e),
    ).toBeInstanceOf(ForbiddenError);
    signInAs('active_member');
    expect(
      await onboarding.insights({ chapterId: 'ch-1' }).catch((e: unknown) => e),
    ).toBeInstanceOf(ForbiddenError);
  });

  it('shows no numbers for a chapter below the minimum group size (logic bug 7, row S6)', async () => {
    signInAs('national_coordinator');
    // Leave ch-4 with three active non-parent members: below k = 5.
    const inChapter = db
      .list('members')
      .filter((m) => m.chapterId === 'ch-4' && m.memberType !== 'parent')
      .filter((m) => db.get('users', m.userId)?.status === 'active');
    for (const member of inChapter.slice(3))
      db.update('users', member.userId, { status: 'suspended' }, 'user');
    const insights = await onboarding.insights({ chapterId: 'ch-4' });
    expect(insights).toMatchObject({ suppressed: true, members: null, respondents: null });
    expect(Object.values(insights.interests).every((n) => n === null)).toBe(true);
    expect(Object.values(insights.ageBands).every((n) => n === null)).toBe(true);
  });

  it('adds up only what each chapter released for the national view', async () => {
    signInAs('national_coordinator');
    const all = await onboarding.insights({ chapterId: null });
    const perChapter = await Promise.all(
      db.list('chapters').map((c) => onboarding.insights({ chapterId: c.id })),
    );
    const released = perChapter.reduce((sum, i) => sum + (i.members ?? 0), 0);
    expect(all.members).toBe(released);
  });
});
