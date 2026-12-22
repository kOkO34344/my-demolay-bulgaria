import { describe, expect, it } from 'vitest';

import {
  WAVE_REMINDER_MAX,
  WAVE_REMINDER_MIN_DAYS,
  isRemindable,
  isWaveEligible,
  previewWave,
  type WaveCandidate,
} from './waves';

const NOW = new Date('2026-10-13T10:00:00.000Z');
const DAY = 86_400_000;

function person(overrides: Partial<WaveCandidate> = {}): WaveCandidate {
  return {
    wave: 3,
    claimState: 'unclaimed',
    hasEmail: true,
    isMinor: false,
    chapterId: 'ch-1',
    claimSentAt: null,
    claimSendCount: 0,
    ...overrides,
  };
}

describe('isWaveEligible', () => {
  it('needs an unclaimed or lost person with an email', () => {
    expect(isWaveEligible(person())).toBe(true);
    expect(isWaveEligible(person({ claimState: 'lost' }))).toBe(true);
    expect(isWaveEligible(person({ hasEmail: false }))).toBe(false);
    expect(isWaveEligible(person({ claimState: 'invited' }))).toBe(false);
    expect(isWaveEligible(person({ claimState: 'claimed' }))).toBe(false);
    expect(isWaveEligible(person({ claimState: 'minor_waiting' }))).toBe(false);
  });
});

describe('isRemindable', () => {
  const invited = (daysAgo: number, count: number) =>
    person({
      claimState: 'invited',
      claimSentAt: new Date(NOW.getTime() - daysAgo * DAY).toISOString(),
      claimSendCount: count,
    });

  it('waits seven days between sends', () => {
    expect(isRemindable(invited(WAVE_REMINDER_MIN_DAYS - 1, 1), NOW)).toBe(false);
    expect(isRemindable(invited(WAVE_REMINDER_MIN_DAYS, 1), NOW)).toBe(true);
  });

  it('allows three reminders after the opening, never a fourth', () => {
    expect(isRemindable(invited(8, 1 + WAVE_REMINDER_MAX - 1), NOW)).toBe(true);
    expect(isRemindable(invited(8, 1 + WAVE_REMINDER_MAX), NOW)).toBe(false);
  });

  it('is only for someone who is invited', () => {
    expect(isRemindable({ ...invited(30, 1), claimState: 'unclaimed' }, NOW)).toBe(false);
    expect(isRemindable({ ...invited(30, 1), claimState: 'claimed' }, NOW)).toBe(false);
  });
});

describe('previewWave', () => {
  it('counts people and never names one', () => {
    const preview = previewWave(
      3,
      [
        person(),
        person({ isMinor: true, chapterId: 'ch-2' }),
        person({ hasEmail: false }),
        person({
          claimState: 'invited',
          claimSentAt: new Date(NOW.getTime() - 9 * DAY).toISOString(),
          claimSendCount: 1,
        }),
        person({ claimState: 'claimed' }),
        person({ claimState: 'minor_waiting' }),
        person({ wave: 2 }),
        person({ wave: null }),
      ],
      NOW,
    );
    expect(preview).toEqual({
      wave: 3,
      inWave: 6,
      eligible: 2,
      withoutEmail: 1,
      alreadyInvited: 1,
      alreadyClaimed: 2,
      minorsAmongEligible: 1,
      remindable: 1,
      perChapter: [
        { chapterId: 'ch-1', eligible: 1 },
        { chapterId: 'ch-2', eligible: 1 },
      ],
    });
    expect(JSON.stringify(preview)).not.toMatch(/firstName|lastName|displayName|"email"|@/i);
  });
});
