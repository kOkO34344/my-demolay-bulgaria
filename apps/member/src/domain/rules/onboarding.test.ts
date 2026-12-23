import { describe, expect, it } from 'vitest';

import type { RawAudienceInsights } from '@/domain';

import { addInsights, ageBandOf, onboardingAnswerErrors, suppressInsights } from './onboarding';

const NOW = new Date('2026-10-13T10:00:00.000Z');
const none = { interests: [], availability: [], helpOffers: [] };

describe('ageBandOf', () => {
  it('bands ages for event planning', () => {
    expect(ageBandOf('2014-10-13', NOW)).toBe('12_17');
    expect(ageBandOf('2012-10-13', NOW)).toBe('12_17');
    expect(ageBandOf('2008-10-14', NOW)).toBe('12_17');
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

/** The cases of supabase/tests/database/85_accounts_onboarding.sql (`internal.suppress_insights`). */
function raw(
  members: number,
  respondents: number,
  ageBands: [number, number, number, number],
): RawAudienceInsights {
  return {
    chapterId: null,
    members,
    respondents,
    interests: { leadership: 9, sports: 2 } as RawAudienceInsights['interests'],
    availability: { saturdays: 9 } as RawAudienceInsights['availability'],
    helpOffers: { driving: 9 } as RawAudienceInsights['helpOffers'],
    ageBands: {
      '12_17': ageBands[0],
      '18_20': ageBands[1],
      '21_29': ageBands[2],
      '30_plus': ageBands[3],
    },
  };
}

describe('suppressInsights (logic bug 7)', () => {
  it('hides everything when the population is below k', () => {
    const out = suppressInsights(raw(4, 4, [1, 1, 1, 1]), 5);
    expect(out.suppressed).toBe(true);
    expect(out.members).toBeNull();
    expect(out.respondents).toBeNull();
    expect(Object.values(out.interests).every((n) => n === null)).toBe(true);
    expect(Object.values(out.ageBands).every((n) => n === null)).toBe(true);
    expect(out.minGroupSize).toBe(5);
  });

  it('hides a second age band when exactly one is hidden (bands are never merged)', () => {
    const out = suppressInsights(raw(30, 20, [10, 4, 6, 10]), 5);
    expect(out.ageBands).toEqual({ '12_17': 10, '18_20': null, '21_29': null, '30_plus': 10 });
    expect(out.suppressed).toBe(false);
  });

  it('needs no further suppression when two bands are hidden', () => {
    const out = suppressInsights(raw(30, 20, [10, 4, 3, 13]), 5);
    expect(out.ageBands).toEqual({ '12_17': 10, '18_20': null, '21_29': null, '30_plus': 13 });
  });

  it('nulls every answer count when the respondents are below k, but keeps the age bands', () => {
    const out = suppressInsights(raw(30, 3, [10, 11, 12, 13]), 5);
    expect(out.respondents).toBeNull();
    expect(out.members).toBe(30);
    expect(out.interests).toEqual({ leadership: null, sports: null });
    expect(out.availability).toEqual({ saturdays: null });
    expect(out.helpOffers).toEqual({ driving: null });
    expect(out.ageBands).toEqual({ '12_17': 10, '18_20': 11, '21_29': 12, '30_plus': 13 });
  });

  it('hides single cells below k', () => {
    const out = suppressInsights(raw(30, 20, [10, 11, 12, 13]), 5);
    expect(out.interests).toEqual({ leadership: 9, sports: null });
    expect(out.respondents).toBe(20);
  });
});

describe('addInsights', () => {
  it('adds released cells and keeps a cell null only while no chapter released it', () => {
    const a = suppressInsights(raw(30, 20, [10, 11, 12, 13]), 5);
    const b = suppressInsights(raw(2, 0, [1, 1, 0, 0]), 5);
    const total = addInsights(a, b);
    expect(total.members).toBe(30);
    expect(total.interests.sports).toBeNull();
    expect(total.interests.leadership).toBe(9);
    expect(total.ageBands['12_17']).toBe(10);
    expect(total.suppressed).toBe(false);
  });
});
