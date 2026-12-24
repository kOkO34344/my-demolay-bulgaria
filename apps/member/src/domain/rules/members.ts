import { toSofiaDateKey } from '@/i18n/format';
import type { ISODate, MemberType } from '@/domain';
import { DB_LIMITS } from '@/domain/limits';

/**
 * Membership rules from the brief (docs/BRIEF.md › Constraints, docs/ROLES-AND-PERMISSIONS.md §5):
 *  - minimum age 12 (owner, 2026-12-22; docs/DECISIONS.md reverses the 14 of the brief); date of
 *    birth is mandatory for active members;
 *  - the transition to senior at 21 is automatic from the date of birth (the scheduled job of
 *    M2d); an officer keeps his office until the end of the term;
 *  - nothing published by a member under 18 reaches the public site without an adult approving it.
 */

export const MINIMUM_MEMBER_AGE: number = DB_LIMITS.MIN_AGE;
export const SENIOR_TRANSITION_AGE: number = DB_LIMITS.SENIOR_AGE;
export const ADULT_AGE: number = DB_LIMITS.ADULT_AGE;

/** Completed years between a birth date and `now` (Europe/Sofia calendar), or null when unknown. */
export function ageOn(birthDate: ISODate | null, now: Date): number | null {
  if (!birthDate) return null;
  const [by, bm, bd] = birthDate.split('-').map(Number) as [number, number, number];
  const [ny, nm, nd] = toSofiaDateKey(now).split('-').map(Number) as [number, number, number];
  const hadBirthday = nm > bm || (nm === bm && nd >= bd);
  return ny - by - (hadBirthday ? 0 : 1);
}

/** Old enough to join (unknown birth date fails: it is mandatory). */
export function meetsMinimumAge(birthDate: ISODate | null, now: Date): boolean {
  const age = ageOn(birthDate, now);
  return age !== null && age >= MINIMUM_MEMBER_AGE;
}

/** Aged `SENIOR_AGE` (21) or more on the Europe/Sofia date (false when the birth date is unknown). */
export function isSeniorAge(birthDate: ISODate | null, now: Date): boolean {
  const age = ageOn(birthDate, now);
  return age !== null && age >= SENIOR_TRANSITION_AGE;
}

/**
 * An active member aged 21 or more is due to become a senior. The pure predicate of the scheduled
 * job (`runSeniorTransition`); it never touches a role assignment.
 */
export function isDueForSeniorTransition(
  member: { memberType: MemberType; birthDate: ISODate | null },
  now: Date,
): boolean {
  return member.memberType === 'active' && isSeniorAge(member.birthDate, now);
}

/**
 * Content by this author needs an adult's approval before it may be mirrored to the public site.
 * Unknown age is treated as a minor (fail safe).
 */
export function needsAdultApprovalForPublic(authorBirthDate: ISODate | null, now: Date): boolean {
  const age = ageOn(authorBirthDate, now);
  return age === null || age < ADULT_AGE;
}

/** Oldest plausible age; anything above is a typing mistake. */
const MAXIMUM_PLAUSIBLE_AGE = 110;

export interface SignupAgeProblem {
  /** i18n key (fragment `signup` or `validation`). */
  key: string;
  /** Blocks signup. Non-blocking problems are shown to the verifier, who decides. */
  blocking: boolean;
}

/**
 * Whether a date of birth fits the member type chosen at signup (null when it does):
 *  - blocking: no date, an implausible date, anyone under 12 (M2d, R1 and R3 of the spec; was 14),
 *    and advisors or parents under 18;
 *  - for the verifier only: a "senior" under 21. An "active" claimant or signup aged 21 or more
 *    is no longer flagged: the rule makes them a senior (R3, M2d.2).
 */
export function signupAgeProblem(
  memberType: MemberType,
  birthDate: ISODate | null,
  now: Date,
): SignupAgeProblem | null {
  const age = ageOn(birthDate, now);
  const block = (key: string): SignupAgeProblem => ({ key, blocking: true });
  const flag = (key: string): SignupAgeProblem => ({ key, blocking: false });
  if (age === null) return block('validation.required');
  if (age < 0 || age > MAXIMUM_PLAUSIBLE_AGE) return block('validation.invalidDate');
  if (age < MINIMUM_MEMBER_AGE) return block('signup.errors.tooYoung');
  if ((memberType === 'advisor' || memberType === 'parent') && age < ADULT_AGE) {
    return block('signup.errors.adultRequired');
  }
  if (memberType === 'senior' && age < SENIOR_TRANSITION_AGE)
    return flag('signup.checks.seniorTooYoung');
  return null;
}
