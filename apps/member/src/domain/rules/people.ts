import { toSofiaDateKey } from '@/i18n/format';
import { DB_LIMITS } from '@/domain/limits';
import type { ChapterKind } from '@/domain/types/chapters';
import type { ISODate } from '@/domain/types/common';
import type { ClaimField, ClaimState, PersonMemberType, WaveNumber } from '@/domain/types/people';

import { ageOn } from './members';

/**
 * Pure rules of the people registry (M2d). Everything runs on the Europe/Sofia calendar date, as
 * the database does. Imported by path (`@/domain/rules/people`), not through the barrel.
 */

export { ageBandOf } from './onboarding';

export type PendingStatus = 'pending' | 'active' | 'suspended' | 'expelled';

export interface ClaimStateInput {
  /** `person_records.claimed_user_id`. */
  claimedUserId: string | null;
  /** The status of the claimed account, or null when no member row exists. */
  accountStatus: PendingStatus | null;
  /** A pending claim invitation exists for the person. */
  hasPendingInvitation: boolean;
  /** Under 18 (known). */
  isMinor: boolean;
}

/**
 * The claim state, derived as `internal.person_claim_state` does (A4):
 * `claimed` when the member row exists, `minor_waiting` when that member is a pending minor,
 * `lost` when the record names an account that no longer exists (the claim was rejected or erased:
 * claimable again), `invited` while a claim invitation is pending, otherwise `unclaimed`.
 */
export function claimState(input: ClaimStateInput): ClaimState {
  if (input.claimedUserId) {
    if (input.accountStatus === null) return 'lost';
    return input.accountStatus === 'pending' && input.isMinor ? 'minor_waiting' : 'claimed';
  }
  return input.hasPendingInvitation ? 'invited' : 'unclaimed';
}

/** Whether the person can still be sent a claim link (not claimed, not waiting as a minor). */
export function isClaimable(state: ClaimState): boolean {
  return state === 'unclaimed' || state === 'lost' || state === 'invited';
}

/**
 * The type a person has today: an active member aged 21 or more is a senior (decision 8), whether
 * or not the scheduled job has run yet. A passed `majorityOn` date counts the same way.
 */
export function effectiveMemberType(
  memberType: PersonMemberType,
  birthDate: ISODate | null,
  now: Date,
  majorityOn: ISODate | null = null,
): PersonMemberType {
  if (memberType !== 'active') return memberType;
  const age = ageOn(birthDate, now);
  if (age !== null && age >= DB_LIMITS.SENIOR_AGE) return 'senior';
  if (majorityOn && majorityOn <= toSofiaDateKey(now)) return 'senior';
  return memberType;
}

/** Under 18 on the Sofia date. An unknown birth date is not a minor here (see `presumedMinor`). */
export function isMinor(birthDate: ISODate | null, now: Date): boolean {
  const age = ageOn(birthDate, now);
  return age !== null && age < DB_LIMITS.ADULT_AGE;
}

/**
 * The claim preview's reading: under 18, or unknown for an active member (who must say, and may
 * turn out to be a minor). Never a reason to refuse: only to ask for a parent email later.
 */
export function presumedMinor(
  memberType: PersonMemberType,
  birthDate: ISODate | null,
  now: Date,
): boolean {
  return birthDate === null ? memberType === 'active' : isMinor(birthDate, now);
}

/**
 * A chapter of kind `at_large` holds advisors only; no active member (and no senior) is at large.
 * The database enforces it with a trigger (`internal.at_large_guard`); the import and the admin
 * edit refuse it with `peopleDb.errors.atLargeAdvisorsOnly`.
 */
export function mayBeAtLarge(chapterKind: ChapterKind, memberType: string): boolean {
  return chapterKind !== 'at_large' || memberType === 'advisor';
}

/** The registry's status says the person is no longer active (case-insensitive, trimmed). */
export function isInactiveStatus(diStatus: string | null | undefined): boolean {
  return (diStatus ?? '').trim().toLowerCase() === 'inactive';
}

/** Below the age at which a parent gives the consents (14; the Bulgarian digital age of consent). */
export function needsParentConsent(birthDate: ISODate | null, now: Date): boolean {
  const age = ageOn(birthDate, now);
  return age !== null && age < DB_LIMITS.PARENT_CONSENT_AGE;
}

const MASTER_COUNCILOR_TITLES = new Set([
  'master councilor',
  'master councillor',
  'главен съветник',
]);

/** A current Master Councilor position (not the Senior or Junior Councilor, not a deputy). */
export function isMasterCouncilorPosition(position: { code?: string; title: string }): boolean {
  if (position.code === 'CH_MASTER_COUNCILOR') return true;
  return MASTER_COUNCILOR_TITLES.has(position.title.trim().toLocaleLowerCase());
}

/**
 * The wave suggested for a person: advisors 1, a current Master Councilor 2, everyone else 3. Only
 * the positions of the CSV count: the ledger's office is stale and never feeds a rule.
 */
export function suggestedWave(person: {
  memberType: PersonMemberType;
  positions: ReadonlyArray<{ code?: string; title: string }>;
}): WaveNumber {
  if (person.memberType === 'advisor') return 1;
  if (person.positions.some(isMasterCouncilorPosition)) return 2;
  return 3;
}

/** The fields a claimant still has to give: the birth date, a phone and an address. */
export function missingClaimFields(person: {
  birthDate: ISODate | null;
  phone: string | null;
  addressLine: string | null;
  city?: string | null;
}): ClaimField[] {
  const missing: ClaimField[] = [];
  if (!person.birthDate) missing.push('birthDate');
  if (!person.phone?.trim()) missing.push('phone');
  if (!person.addressLine?.trim() && !person.city?.trim()) missing.push('address');
  return missing;
}
