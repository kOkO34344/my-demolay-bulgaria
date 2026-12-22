import { describe, expect, it } from 'vitest';

import { CONSENT_KINDS, LOCALES, MEMBER_TYPES } from '@/domain';

import {
  FUNCTION_CONTRACTS,
  FUNCTION_NAMES,
  MESSAGE_LANGUAGES,
  SIGNUP_CONSENT_KINDS,
  SIGNUP_MEMBER_TYPES,
  functionErrorBodySchema,
  invitationEmailRequestSchema,
  resourceDownloadResponseSchema,
  signupRequestSchema,
  signupVerifyResponseSchema,
} from './contracts/functions';

const SIGNUP_ID = '6f1c2d3e-4a5b-4c6d-8e7f-001122334455';

const input = {
  memberType: 'active',
  firstName: 'Martin',
  lastName: 'Georgiev',
  email: 'martin@example.org',
  phone: '+359000000990',
  birthDate: '2009-03-01',
  chapterId: 'c0a00000-0000-4000-8000-000000000001',
  demId: null,
  childDemId: null,
  password: 'a-local-test-password',
  consents: { privacy: true, terms: true, photo: false },
  consentVersions: { privacy: '2026-09', terms: '2026-09', photo: '2026-09' },
};

describe('function contracts', () => {
  it('repeat the domain constants they cannot import', () => {
    expect([...SIGNUP_MEMBER_TYPES]).toEqual([...MEMBER_TYPES]);
    expect([...SIGNUP_CONSENT_KINDS]).toEqual([...CONSENT_KINDS]);
    expect([...MESSAGE_LANGUAGES].sort()).toEqual([...LOCALES].sort());
  });

  it('name exactly the three functions handed to M4b', () => {
    expect(Object.keys(FUNCTION_CONTRACTS).sort()).toEqual([...FUNCTION_NAMES].sort());
  });

  it('accept the three signup actions, with or without a language', () => {
    expect(signupRequestSchema.safeParse({ action: 'start', input }).success).toBe(true);
    expect(
      signupRequestSchema.safeParse({ action: 'start', input: { ...input, language: 'en' } })
        .success,
    ).toBe(true);
    expect(signupRequestSchema.safeParse({ action: 'resend', signupId: SIGNUP_ID }).success).toBe(
      true,
    );
    expect(
      signupRequestSchema.safeParse({
        action: 'verify',
        signupId: SIGNUP_ID,
        emailCode: '123456',
        phoneCode: '654321',
      }).success,
    ).toBe(true);
  });

  it('require the consent versions the client was shown', () => {
    const { consentVersions: _omit, ...withoutVersions } = input;
    expect(signupRequestSchema.safeParse({ action: 'start', input: withoutVersions }).success).toBe(
      false,
    );
  });

  it('refuse unknown keys, other languages and malformed codes', () => {
    expect(
      signupRequestSchema.safeParse({ action: 'start', input: { ...input, role: 'admin' } })
        .success,
    ).toBe(false);
    expect(
      signupRequestSchema.safeParse({ action: 'start', input: { ...input, language: 'de' } })
        .success,
    ).toBe(false);
    expect(
      signupRequestSchema.safeParse({
        action: 'verify',
        signupId: SIGNUP_ID,
        emailCode: '12345',
        phoneCode: '654321',
      }).success,
    ).toBe(false);
    expect(signupRequestSchema.safeParse({ action: 'finalize', signupId: SIGNUP_ID }).success).toBe(
      false,
    );
  });

  it('describe both verify outcomes', () => {
    expect(
      signupVerifyResponseSchema.safeParse({ verified: true, status: 'pending_verification' })
        .success,
    ).toBe(true);
    expect(
      signupVerifyResponseSchema.safeParse({
        verified: false,
        error: 'signup.errors.wrongCode',
        field: 'phoneCode',
        attemptsLeft: 2,
      }).success,
    ).toBe(true);
    expect(
      signupVerifyResponseSchema.safeParse({
        verified: false,
        error: 'signup.errors.tooManyAttempts',
        field: null,
        attemptsLeft: 0,
      }).success,
    ).toBe(true);
    expect(signupVerifyResponseSchema.safeParse({ verified: true }).success).toBe(false);
  });

  it('never accept a caller-supplied link for an invitation email', () => {
    expect(
      invitationEmailRequestSchema.safeParse({ invitationId: SIGNUP_ID, token: 'raw-token' })
        .success,
    ).toBe(true);
    expect(
      invitationEmailRequestSchema.safeParse({
        invitationId: SIGNUP_ID,
        token: 'raw-token',
        link: 'https://evil.example/phish',
      }).success,
    ).toBe(false);
  });

  it('describe a download ticket, watermarked or not', () => {
    const ticket = {
      url: 'https://abc.supabase.co/storage/v1/object/sign/resources/x?token=t',
      fileName: 'minutes.pdf',
      contentType: 'application/pdf',
      fileSize: 1234,
      requestedAt: '2026-12-21T10:00:00.000Z',
      watermarkedFor: null,
    };
    expect(resourceDownloadResponseSchema.safeParse(ticket).success).toBe(true);
    expect(
      resourceDownloadResponseSchema.safeParse({
        ...ticket,
        watermarkedFor: { en: 'Martin Georgiev', bg: 'Мартин Георгиев' },
      }).success,
    ).toBe(true);
    expect(
      resourceDownloadResponseSchema.safeParse({ ...ticket, url: 'javascript:alert(1)' }).success,
    ).toBe(false);
  });

  it('give every error a listed status and a key', () => {
    expect(
      functionErrorBodySchema.safeParse({
        error: { status: 429, key: 'common.errors.rateLimited', retryAfterSeconds: 60 },
      }).success,
    ).toBe(true);
    expect(
      functionErrorBodySchema.safeParse({
        error: { status: 413, key: 'common.errors.fileTooLarge', params: { max: '50 MB' } },
      }).success,
    ).toBe(true);
    expect(functionErrorBodySchema.safeParse({ error: { status: 418, key: 'x' } }).success).toBe(
      false,
    );
    expect(functionErrorBodySchema.safeParse({ error: { status: 403 } }).success).toBe(false);
  });
});
