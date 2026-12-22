import { describe, expect, it } from 'vitest';

import {
  ageBandOf,
  onboardingAnswerErrors,
  suppressInsights,
  type RawInsights,
} from './onboarding';

const NOW = new Date('2026-10-13T10:00:00.000Z');
const none = { interests: [], availability: [], helpOffers: [] };

describe('ageBandOf', () => {
  it('bands ages for event planning', () => {
    expect(ageBandOf('2012-10-13', NOW)).toBe('14_17');
    expect(ageBandOf('2008-10-14', NOW)).toBe('14_17');
    expect(ageBandOf('2008-10-13', NOW)).toBe('18_20');
    expect(ageBandOf('2005-10-13', NOW)).toBe('21_29');
    expect(ageBandOf('1990-01-01', NOW)).toBe('30_plus');
    expect(ageBandOf(null, NOW)).toBeNull();
  });
});

describe('onboardingAnswerErrors', () => {
  it('asks active members for at least one interest and one time', () => {
    expect(onboardingAnswerErrors('active', none)).toEqual({
      interests: 'onboarding.errors.pickOne',
      availability: 'onboarding.errors.pickOne',
    });
    expect(
      onboardingAnswerErrors('active', {
        interests: ['sports'],
        availability: ['saturdays'],
        helpOffers: [],
      }),
    ).toEqual({});
  });

  it('lets parents answer nothing, but never about interests', () => {
    expect(onboardingAnswerErrors('parent', none)).toEqual({});
    expect(onboardingAnswerErrors('parent', { ...none, interests: ['sports'] })).toEqual({
      interests: 'validation.invalid',
    });
  });

  it('accepts only the ways of helping offered to the type', () => {
    expect(
      onboardingAnswerErrors('active', {
        interests: ['social'],
        availability: ['sundays'],
        helpOffers: ['driving'],
      }),
    ).toEqual({ helpOffers: 'validation.invalid' });
    expect(
      onboardingAnswerErrors('advisor', {
        ...none,
        availability: ['sundays'],
        helpOffers: ['driving'],
      }),
    ).toEqual({});
  });
});

describe('suppressInsights (port of internal.suppress_insights, k = 5)', () => {
  const raw = (over: Partial<RawInsights> = {}): RawInsights => ({
    members: 12,
    respondents: 9,
    interests: { service: 7, sports: 2 },
    availability: { saturdays: 9 },
    ageBands: { '14_17': 6, '18_20': 4, '21_29': 2, '30_plus': 0 },
    helpOffers: { event_help: 5 },
    ...over,
  });

  it('hides everything when the population is under k', () => {
    const out = suppressInsights(raw({ members: 4 }));
    expect(out).toMatchObject({ members: null, respondents: null, suppressed: true });
    expect(Object.values(out.interests)).toEqual([null, null]);
    expect(Object.keys(out.ageBands)).toHaveLength(4);
    expect(Object.values(out.ageBands).every((n) => n === null)).toBe(true);
  });

  it('shows cells of k or more, hides the rest, and keeps the population', () => {
    const out = suppressInsights(raw());
    expect(out).toMatchObject({ members: 12, respondents: 9, suppressed: false });
    expect(out.interests).toEqual({ service: 7, sports: null });
    expect(out.helpOffers).toEqual({ event_help: 5 });
  });

  it('hides every cell but the age bands when the respondents are under k', () => {
    const out = suppressInsights(raw({ respondents: 3, ageBands: { a: 6, b: 5 } }));
    expect(out.respondents).toBeNull();
    expect(out.interests).toEqual({ service: null, sports: null });
    expect(out.ageBands).toEqual({ a: 6, b: 5 });
  });

  it('hides the smallest remaining age band when exactly one is hidden', () => {
    const out = suppressInsights(
      raw({ ageBands: { '14_17': 9, '18_20': 3, '21_29': 5, '30_plus': 6 } }),
    );
    // 18_20 is under k; 21_29 is the smallest of the rest and goes too.
    expect(out.ageBands).toEqual({ '14_17': 9, '18_20': null, '21_29': null, '30_plus': 6 });
  });

  it('does not hide a second band when two or none are hidden', () => {
    expect(suppressInsights(raw()).ageBands).toEqual({
      '14_17': 6,
      '18_20': null,
      '21_29': null,
      '30_plus': null,
    });
    expect(suppressInsights(raw({ ageBands: { a: 6, b: 7, c: 8, d: 9 } })).ageBands).toEqual({
      a: 6,
      b: 7,
      c: 8,
      d: 9,
    });
  });
});
