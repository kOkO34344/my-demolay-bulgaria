import { describe, expect, it } from 'vitest';

import {
  birthDateProblem,
  claimDetailsProblems,
  claimNeedsParentEmail,
  claimUnderParentConsentAge,
  parentEmailDomain,
  parentEmailProblem,
} from './claimForm';

const NOW = new Date('2026-12-23T10:00:00Z');
const bornYearsAgo = (years: number) => `${2026 - years}-03-20`;

const adultOnFile = { needsBirthDate: false, requiresParentEmail: false };
const minorOnFile = { needsBirthDate: false, requiresParentEmail: true };
// With no date on file the preview presumes a minor; the typed date decides.
const noDate = { needsBirthDate: true, requiresParentEmail: true };

describe('birthDateProblem', () => {
  it('asks for a date, refuses a non-date and an implausible one', () => {
    expect(birthDateProblem('', NOW)).toBe('validation.required');
    expect(birthDateProblem('20-03-2010', NOW)).toBe('validation.invalidDate');
    expect(birthDateProblem('2010-02-31', NOW)).toBe('validation.invalidDate');
    expect(birthDateProblem('2999-01-01', NOW)).toBe('validation.invalidDate');
    expect(birthDateProblem('1850-01-01', NOW)).toBe('validation.invalidDate');
  });

  it('follows the minimum age of 12', () => {
    expect(birthDateProblem(bornYearsAgo(11), NOW)).toBe('signup.errors.tooYoung');
    expect(birthDateProblem(bornYearsAgo(12), NOW)).toBeNull();
    expect(birthDateProblem(bornYearsAgo(15), NOW)).toBeNull();
    expect(birthDateProblem(bornYearsAgo(40), NOW)).toBeNull();
  });
});

describe('parentEmailProblem', () => {
  it('requires an address that looks like one', () => {
    expect(parentEmailProblem('')).toBe('peopleDb.errors.parentEmailRequired');
    expect(parentEmailProblem('   ')).toBe('peopleDb.errors.parentEmailRequired');
    expect(parentEmailProblem('not-an-email')).toBe('validation.invalidEmail');
    expect(parentEmailProblem(' parent@example.org ')).toBeNull();
  });
});

describe('claimNeedsParentEmail', () => {
  it('follows the preview when the record has a birth date', () => {
    expect(claimNeedsParentEmail(adultOnFile, '', NOW)).toBe(false);
    expect(claimNeedsParentEmail(minorOnFile, '', NOW)).toBe(true);
  });

  it('follows the typed date when the record has none', () => {
    expect(claimNeedsParentEmail(noDate, '', NOW)).toBe(false);
    expect(claimNeedsParentEmail(noDate, bornYearsAgo(15), NOW)).toBe(true);
    expect(claimNeedsParentEmail(noDate, bornYearsAgo(17), NOW)).toBe(true);
    expect(claimNeedsParentEmail(noDate, bornYearsAgo(19), NOW)).toBe(false);
    expect(claimNeedsParentEmail(noDate, 'nonsense', NOW)).toBe(false);
  });
});

describe('claimDetailsProblems', () => {
  it('has nothing to say about an adult whose record is complete', () => {
    expect(claimDetailsProblems(adultOnFile, { birthDate: '', parentEmail: '' }, NOW)).toEqual({});
  });

  it('requires the date when the record lacks it, and no parent for an adult', () => {
    expect(claimDetailsProblems(noDate, { birthDate: '', parentEmail: '' }, NOW)).toEqual({
      birthDate: 'validation.required',
    });
    expect(
      claimDetailsProblems(noDate, { birthDate: bornYearsAgo(19), parentEmail: '' }, NOW),
    ).toEqual({});
  });

  it('requires the parent for a minor of 15 whose date was typed', () => {
    expect(
      claimDetailsProblems(noDate, { birthDate: bornYearsAgo(15), parentEmail: '' }, NOW),
    ).toEqual({ parentEmail: 'peopleDb.errors.parentEmailRequired' });
    expect(
      claimDetailsProblems(
        noDate,
        { birthDate: bornYearsAgo(15), parentEmail: 'parent@example.org' },
        NOW,
      ),
    ).toEqual({});
  });

  it('requires the parent for a minor on file', () => {
    expect(claimDetailsProblems(minorOnFile, { birthDate: '', parentEmail: 'x' }, NOW)).toEqual({
      parentEmail: 'validation.invalidEmail',
    });
  });

  it('refuses a person under 12 before asking for a parent', () => {
    expect(
      claimDetailsProblems(noDate, { birthDate: bornYearsAgo(10), parentEmail: '' }, NOW),
    ).toEqual({ birthDate: 'signup.errors.tooYoung' });
  });
});

describe('claimUnderParentConsentAge', () => {
  it('uses the preview, or the typed date when the record has none', () => {
    const base = { underParentConsentAge: false, needsBirthDate: false };
    expect(claimUnderParentConsentAge({ ...base, underParentConsentAge: true }, '', NOW)).toBe(
      true,
    );
    expect(claimUnderParentConsentAge(base, bornYearsAgo(13), NOW)).toBe(false);
    const asking = { underParentConsentAge: false, needsBirthDate: true };
    expect(claimUnderParentConsentAge(asking, bornYearsAgo(13), NOW)).toBe(true);
    expect(claimUnderParentConsentAge(asking, bornYearsAgo(15), NOW)).toBe(false);
    expect(claimUnderParentConsentAge(asking, '', NOW)).toBe(false);
  });
});

describe('parentEmailDomain', () => {
  it('keeps only the part after the at sign', () => {
    expect(parentEmailDomain(' Parent@Example.ORG ')).toBe('example.org');
    expect(parentEmailDomain('nothing')).toBeNull();
  });
});
