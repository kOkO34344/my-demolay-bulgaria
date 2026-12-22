import type { ISODateTime } from '@/domain/types/common';
import type { ClaimState, WaveNumber, WavePreview } from '@/domain/types/people';

import { isClaimable } from './people';

/**
 * Rules of the rollout waves (M2d.7). A wave is a group of people the sysadmin opens at his own
 * pace: opening creates one claim invitation per eligible person. Counts only, never names.
 * `CLAIM_TTL_DAYS` lives in `types/invitations.ts`.
 */

/** Most people one call may send to (`WAVE_BATCH_MAX`). */
export const WAVE_BATCH_MAX = 100;
/** Most people "Send link now" names at once. */
export const WAVE_SEND_ONE_MAX = 5;
/** Reminders a person gets at most, and the days between two sends. */
export const WAVE_REMINDER_MAX = 3;
export const WAVE_REMINDER_MIN_DAYS = 7;
/** People one `person_set_wave` call may assign. */
export const WAVE_ASSIGN_MAX = 200;

export interface WaveCandidate {
  wave: WaveNumber | null;
  claimState: ClaimState;
  hasEmail: boolean;
  isMinor: boolean;
  chapterId: string;
  claimSentAt: ISODateTime | null;
  claimSendCount: number;
}

/** Eligible to be sent a link: unclaimed or lost, with an email, not already invited. */
export function isWaveEligible(person: Pick<WaveCandidate, 'claimState' | 'hasEmail'>): boolean {
  return (person.claimState === 'unclaimed' || person.claimState === 'lost') && person.hasEmail;
}

/** May receive a reminder now: invited, fewer than three sends of reminders, and 7 days since. */
export function isRemindable(
  person: Pick<WaveCandidate, 'claimState' | 'claimSentAt' | 'claimSendCount' | 'hasEmail'>,
  now: Date,
): boolean {
  if (person.claimState !== 'invited' || !person.hasEmail || !person.claimSentAt) return false;
  // The first send is the opening; three reminders follow it.
  if (person.claimSendCount - 1 >= WAVE_REMINDER_MAX) return false;
  const waited = now.getTime() - Date.parse(person.claimSentAt);
  return waited >= WAVE_REMINDER_MIN_DAYS * 86_400_000;
}

/** Counts for the preview of a wave over the people that match its filter. */
export function previewWave(
  wave: WaveNumber,
  people: readonly WaveCandidate[],
  now: Date,
): WavePreview {
  const inWave = people.filter((p) => p.wave === wave);
  const eligible = inWave.filter(isWaveEligible);
  const perChapter = new Map<string, number>();
  for (const person of eligible) {
    perChapter.set(person.chapterId, (perChapter.get(person.chapterId) ?? 0) + 1);
  }
  return {
    wave,
    inWave: inWave.length,
    eligible: eligible.length,
    withoutEmail: inWave.filter((p) => !p.hasEmail && isClaimable(p.claimState)).length,
    alreadyInvited: inWave.filter((p) => p.claimState === 'invited').length,
    alreadyClaimed: inWave.filter(
      (p) => p.claimState === 'claimed' || p.claimState === 'minor_waiting',
    ).length,
    minorsAmongEligible: eligible.filter((p) => p.isMinor).length,
    remindable: inWave.filter((p) => isRemindable(p, now)).length,
    perChapter: [...perChapter.entries()]
      .map(([chapterId, count]) => ({ chapterId, eligible: count }))
      .sort((a, b) => a.chapterId.localeCompare(b.chapterId, 'en', { numeric: true })),
  };
}
