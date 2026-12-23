import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { CONSENT_KINDS, LOCALES, MEMBER_TYPES } from '@/domain';

import {
  FUNCTION_CONTRACTS,
  FUNCTION_NAMES,
  MESSAGE_LANGUAGES,
  SCHEDULED_JOBS,
  SIGNUP_CONSENT_KINDS,
  SIGNUP_MEMBER_TYPES,
  avatarResizeRequestSchema,
  devSinkQuerySchema,
  functionErrorBodySchema,
  healthResponseSchema,
  hookResponseSchema,
  invitationEmailRequestSchema,
  resourceDownloadRequestSchema,
  resourceDownloadResponseSchema,
  scheduledRequestSchema,
  sendEmailHookSchema,
  sendOutboxRequestSchema,
  sendSmsHookSchema,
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

const root = import.meta.dirname;
const fixture = (file: string): unknown =>
  JSON.parse(readFileSync(path.join(root, 'functions', file), 'utf8'));

describe('function contracts', () => {
  it('repeat the domain constants they cannot import', () => {
    expect([...SIGNUP_MEMBER_TYPES]).toEqual([...MEMBER_TYPES]);
    expect([...SIGNUP_CONSENT_KINDS]).toEqual([...CONSENT_KINDS]);
    expect([...MESSAGE_LANGUAGES].sort()).toEqual([...LOCALES].sort());
  });

  it('cover every function, and each one has an entry point and a config block', () => {
    expect(Object.keys(FUNCTION_CONTRACTS).sort()).toEqual([...FUNCTION_NAMES].sort());
    const config = readFileSync(path.join(root, 'config.jsonc'), 'utf8');
    for (const name of FUNCTION_NAMES) {
      expect(existsSync(path.join(root, 'functions', name, 'index.ts')), name).toBe(true);
      expect(config).toContain(
        `"${name}": { "verify_jwt": false, "import_map": "./functions/deno.json" }`,
      );
    }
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
    // Email code only: the phone code is optional, a malformed one is still refused.
    expect(
      signupRequestSchema.safeParse({ action: 'verify', signupId: SIGNUP_ID, emailCode: '123456' })
        .success,
    ).toBe(true);
    expect(
      signupRequestSchema.safeParse({
        action: 'verify',
        signupId: SIGNUP_ID,
        emailCode: '123456',
        phoneCode: '65',
      }).success,
    ).toBe(false);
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

  it('accept every id Postgres accepts, such as the ones of the seeds', () => {
    const accepts = (resourceId: string) =>
      resourceDownloadRequestSchema.safeParse({ resourceId }).success;
    expect(accepts('8dbcb492-8d81-6119-cb90-da5936fa6870')).toBe(true);
    expect(accepts('not-an-id')).toBe(false);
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

  it('read the payloads GoTrue really sends to the hooks', () => {
    const recovery = sendEmailHookSchema.parse(fixture('send-email/fixtures/recovery.json'));
    expect(recovery.email_data.email_action_type).toBe('recovery');
    expect(recovery.email_data.token).toMatch(/^\d{6}$/);

    const change = sendEmailHookSchema.parse(fixture('send-email/fixtures/email-change.json'));
    expect(change.user.new_email).toBe('new.member@example.org');
    expect(change.email_data.token).toMatch(/^\d{6}$/);
    expect(change.email_data.token_new).toMatch(/^\d{6}$/);
    expect(change.email_data.token_new).not.toBe(change.email_data.token);

    const nonce = sendEmailHookSchema.parse(fixture('send-email/fixtures/reauthentication.json'));
    expect(nonce.email_data.email_action_type).toBe('reauthentication');

    const sms = sendSmsHookSchema.parse(fixture('send-sms/fixtures/phone-change.json'));
    expect(sms.sms.phone).toMatch(/^359\d+$/);
    expect(sms.sms.otp).toMatch(/^\d{6}$/);
    expect(sms.user.new_phone).toBe(sms.sms.phone);
  });

  it('answer a hook with an empty body or a status and a key', () => {
    expect(hookResponseSchema.safeParse({}).success).toBe(true);
    const refused = { http_code: 429, message: 'edgeErrors.errors.smsBudget' };
    expect(hookResponseSchema.safeParse({ error: refused }).success).toBe(true);
    expect(hookResponseSchema.safeParse({ error: { message: 'x' } }).success).toBe(false);
  });

  it('accept only the known jobs, outbox modes and queries', () => {
    for (const job of SCHEDULED_JOBS) {
      expect(scheduledRequestSchema.safeParse({ job }).success).toBe(true);
    }
    expect(scheduledRequestSchema.safeParse({ job: 'drop-everything' }).success).toBe(false);
    expect(sendOutboxRequestSchema.safeParse({ mode: 'immediate' }).success).toBe(true);
    expect(sendOutboxRequestSchema.safeParse({ mode: 'digest', period: 'daily' }).success).toBe(
      true,
    );
    expect(
      sendOutboxRequestSchema.safeParse({ mode: 'digest', period: 'weekly', retry: true }).success,
    ).toBe(true);
    expect(sendOutboxRequestSchema.safeParse({ mode: 'immediate', retry: true }).success).toBe(
      false,
    );
    expect(sendOutboxRequestSchema.safeParse({ mode: 'digest' }).success).toBe(false);
    expect(devSinkQuerySchema.parse({ to: 'a@example.org', limit: '5' }).limit).toBe(5);
    expect(devSinkQuerySchema.safeParse({ limit: '500' }).success).toBe(false);
    expect(avatarResizeRequestSchema.safeParse({ path: '' }).success).toBe(false);
  });

  it('let health answer with ok alone, and with nothing unknown', () => {
    expect(healthResponseSchema.safeParse({ ok: true }).success).toBe(true);
    expect(healthResponseSchema.safeParse({ ok: true, secret: 'x' }).success).toBe(false);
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
