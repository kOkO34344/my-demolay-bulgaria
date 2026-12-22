import { z } from 'zod';

import type { InvitationPreview, ISODate } from '@/domain';
import { signupAgeProblem } from '@/domain/rules/members';
import { isMinor, needsParentConsent } from '@/domain/rules/people';

/**
 * Pure rules of the claim form (M2d.4): what the claim link still asks for, how a typed birth date
 * and a parent's email are checked, and how little of the parent's address is ever shown.
 */

/** What the preview says the claimant must still give. Never carries a birth date. */
export type ClaimNeeds = Pick<InvitationPreview, 'needsBirthDate' | 'requiresParentEmail'>;

export interface ClaimDetailsValues {
  birthDate: string;
  parentEmail: string;
}

export type ClaimDetailsProblems = Partial<Record<keyof ClaimDetailsValues, string>>;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const emailSchema = z.email();

/** The typed birth date as a date, or null while it is empty or not a date. */
function typedDate(value: string): ISODate | null {
  const trimmed = value.trim();
  return ISO_DATE.test(trimmed) && z.iso.date().safeParse(trimmed).success ? trimmed : null;
}

/** An i18n key when the typed birth date is not plausible for a member (minimum age 12), else null. */
export function birthDateProblem(value: string, now: Date): string | null {
  if (value.trim() === '') return 'validation.required';
  const date = typedDate(value);
  if (date === null) return 'validation.invalidDate';
  return signupAgeProblem('active', date, now)?.key ?? null;
}

/**
 * Whether the claim must carry a parent's email: the preview says so (the record's own date makes
 * the person a minor), or the date typed because the record had none does.
 */
export function claimNeedsParentEmail(needs: ClaimNeeds, birthDate: string, now: Date): boolean {
  // With no date on file the preview can only presume (an active member must say): the typed date decides.
  if (!needs.needsBirthDate) return needs.requiresParentEmail;
  const date = typedDate(birthDate);
  return date !== null && isMinor(date, now);
}

/**
 * An i18n key when the parent's email is missing or not an address, else null. That it differs
 * from the claimant's own address is checked by the server (the page only knows a masked hint).
 */
export function parentEmailProblem(value: string): string | null {
  const email = value.trim();
  if (email === '') return 'peopleDb.errors.parentEmailRequired';
  return emailSchema.safeParse(email).success ? null : 'validation.invalidEmail';
}

/** Problems of the claim's details step, by field. Empty when the step may continue. */
export function claimDetailsProblems(
  needs: ClaimNeeds,
  values: ClaimDetailsValues,
  now: Date,
): ClaimDetailsProblems {
  const problems: ClaimDetailsProblems = {};
  if (needs.needsBirthDate) {
    const problem = birthDateProblem(values.birthDate, now);
    if (problem) problems.birthDate = problem;
  }
  // A date that is refused outright needs no parent email yet.
  if (!problems.birthDate && claimNeedsParentEmail(needs, values.birthDate, now)) {
    const problem = parentEmailProblem(values.parentEmail);
    if (problem) problems.parentEmail = problem;
  }
  return problems;
}

/** Whether a parent gives the consents (the claimant is under 14), from the preview or a typed date. */
export function claimUnderParentConsentAge(
  preview: Pick<InvitationPreview, 'underParentConsentAge' | 'needsBirthDate'>,
  birthDate: string,
  now: Date,
): boolean {
  if (preview.underParentConsentAge) return true;
  if (!preview.needsBirthDate) return false;
  return needsParentConsent(typedDate(birthDate), now);
}

/** The part of an email after the `@`: all the page ever shows of a parent's address. */
export function parentEmailDomain(email: string): string | null {
  const domain = email.trim().split('@')[1];
  return domain ? domain.toLowerCase() : null;
}

/** Server error keys for the parent email that have a message of this form's own. */
export const PARENT_EMAIL_SAME_KEY = 'peopleDb.errors.parentEmailSame';
