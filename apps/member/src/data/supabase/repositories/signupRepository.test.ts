import { FunctionsHttpError } from '@supabase/supabase-js';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { signupOptionsSchema } from '@db/contracts/accounts';
import { signupRequestSchema } from '@db/contracts/functions';

import { ApiUnavailableError, ConflictError, NotFoundError, ValidationError } from '@/data/errors';
import type { SignupInput } from '@/domain';

import { createFakeSupabase, fail } from '../testing/fakeClient';
import { CHAPTER_ID, contractFixture, uuid } from '../testing/fixtures';
import { createSupabaseSignupRepository, normalizePhone } from './signupRepository';

afterEach(() => vi.restoreAllMocks());

const input: SignupInput = {
  memberType: 'active',
  firstName: 'Kalin',
  lastName: 'Petrov',
  email: ' Kalin.Petrov@Example.org ',
  phone: '0888 123 456',
  birthDate: '2010-03-20',
  chapterId: CHAPTER_ID,
  demId: 'DEM-BG-20001',
  childDemId: null,
  password: 'Strong!Pass2026',
  consents: { privacy: true, terms: true, photo: false },
  language: 'en',
};

/** What supabase-js hands back for a function that answered with an error status. */
function httpError(status: number, error: Record<string, unknown>) {
  return fail(new FunctionsHttpError(new Response(JSON.stringify({ error }), { status })));
}

const OPTIONS = contractFixture(signupOptionsSchema, {
  chapters: [{ id: CHAPTER_ID, name: { en: 'One', bg: 'Първа' } }],
  consentVersions: { privacy: '2026-09', terms: '2026-09', photo: '2026-09' },
});

const expiresAt = '2026-12-21T10:30:00.000Z';

describe('signup options', () => {
  it('is an anonymous RPC', async () => {
    const options = contractFixture(signupOptionsSchema, {
      chapters: [{ id: CHAPTER_ID, name: { en: 'One', bg: 'Първа' } }],
      consentVersions: { privacy: '2026-09', terms: '2026-09', photo: '2026-09' },
    });
    const fake = createFakeSupabase({ auth: { session: null }, rpc: { signup_options: options } });
    expect(await createSupabaseSignupRepository(fake.deps).options()).toEqual(options);
    expect(fake.rpcCalls('signup_options')[0]?.args).toEqual({});
  });
});

describe('signup start', () => {
  it('invokes the signup function with the contract body and answers a ticket without codes', async () => {
    const handler = vi.fn((_body: unknown) => ({
      signupId: uuid(900),
      expiresAt,
      phoneCode: true,
    }));
    const fake = createFakeSupabase({
      rpc: { signup_options: OPTIONS },
      functions: { signup: handler },
    });
    const ticket = await createSupabaseSignupRepository(fake.deps).start(input);
    const body = handler.mock.calls[0]?.[0];
    expect(signupRequestSchema.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({
      action: 'start',
      input: { phone: '+359888123456', language: 'en', invitationToken: null },
    });
    expect(ticket).toEqual({
      signupId: uuid(900),
      email: 'kalin.petrov@example.org',
      phone: '+359888123456',
      delivery: 'email_sms',
      phoneCode: true,
      expiresAt,
    });
    expect(ticket).not.toHaveProperty('simulatedEmailCode');
    expect(ticket).not.toHaveProperty('simulatedPhoneCode');
  });

  it("passes a minor's parent email to the function and leaves it out otherwise", async () => {
    const handler = vi.fn((_body: unknown) => ({
      signupId: uuid(900),
      expiresAt,
      phoneCode: true,
    }));
    const fake = createFakeSupabase({
      rpc: { signup_options: OPTIONS },
      functions: { signup: handler },
    });
    const repo = createSupabaseSignupRepository(fake.deps);
    await repo.start({ ...input, parentEmail: ' Parent@Example.org ' });
    await repo.start({ ...input, parentEmail: '  ' });
    await repo.start(input);
    const sent = handler.mock.calls.map(
      ([body]) => (body as { input: Record<string, unknown> }).input,
    );
    expect(sent[0]).toMatchObject({ parentEmail: 'Parent@Example.org' });
    expect(sent[1]).not.toHaveProperty('parentEmail');
    expect(sent[2]).not.toHaveProperty('parentEmail');
    expect(signupRequestSchema.safeParse({ action: 'start', input: sent[0] }).success).toBe(true);
  });

  it('sends the consent versions the form was shown, not the ones that are current now', async () => {
    const handler = vi.fn((_body: unknown) => ({
      signupId: uuid(900),
      expiresAt,
      phoneCode: true,
    }));
    const shown = { privacy: '2026-09', terms: '2026-09', photo: '2026-09' };
    let current = { ...OPTIONS, consentVersions: shown };
    const fake = createFakeSupabase({
      rpc: { signup_options: () => current },
      functions: { signup: handler },
    });
    const repo = createSupabaseSignupRepository(fake.deps);
    await repo.options();
    // the documents change after the form was rendered
    current = {
      ...OPTIONS,
      consentVersions: { privacy: '2026-12', terms: '2026-12', photo: '2026-12' },
    };
    await repo.start(input);
    expect(handler.mock.calls[0]?.[0]).toMatchObject({ input: { consentVersions: shown } });
    expect(fake.rpcCalls('signup_options')).toHaveLength(1);
  });

  it('sends the invitation token and no email or chapter of the invitee', async () => {
    const handler = vi.fn((_body: unknown) => ({
      signupId: uuid(900),
      expiresAt,
      phoneCode: true,
    }));
    const fake = createFakeSupabase({
      rpc: { signup_options: OPTIONS },
      functions: { signup: handler },
    });
    await createSupabaseSignupRepository(fake.deps).start({
      ...input,
      email: '',
      chapterId: '',
      invitationToken: 'tok',
    });
    expect(handler.mock.calls[0]?.[0]).toMatchObject({
      input: { invitationToken: 'tok', email: '', chapterId: '' },
    });
  });

  it('is "not connected yet" without the function', async () => {
    const off = createFakeSupabase({
      rpc: { signup_options: OPTIONS },
      env: { functionsEnabled: false },
    });
    await expect(createSupabaseSignupRepository(off.deps).start(input)).rejects.toBeInstanceOf(
      ApiUnavailableError,
    );
    const missing = createFakeSupabase({
      rpc: { signup_options: OPTIONS },
      env: { functionsEnabled: true },
    });
    await expect(createSupabaseSignupRepository(missing.deps).start(input)).rejects.toBeInstanceOf(
      ApiUnavailableError,
    );
  });

  it('maps a validation error of the function to its field', async () => {
    const fake = createFakeSupabase({
      rpc: { signup_options: OPTIONS },
      functions: {
        signup: () =>
          httpError(422, { status: 422, key: 'validation.invalidEmail', field: 'email' }),
      },
    });
    const error = await createSupabaseSignupRepository(fake.deps)
      .start(input)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).fieldErrors).toHaveProperty('email');
  });
});

describe('the human check token', () => {
  it('goes to the function with start and resend, and is left out without one', async () => {
    const handler = vi.fn((body: unknown) =>
      (body as { action: string }).action === 'resend'
        ? { expiresAt, phoneCode: true }
        : { signupId: uuid(900), expiresAt, phoneCode: true },
    );
    const fake = createFakeSupabase({
      rpc: { signup_options: OPTIONS },
      functions: { signup: handler },
    });
    const repo = createSupabaseSignupRepository(fake.deps);
    await repo.start(input, 'token-1');
    await repo.resend(uuid(900), 'token-2');
    await repo.start(input);
    const bodies = handler.mock.calls.map(([body]) => body as Record<string, unknown>);
    expect(bodies[0]).toMatchObject({ action: 'start', turnstileToken: 'token-1' });
    expect(bodies[1]).toEqual({ action: 'resend', signupId: uuid(900), turnstileToken: 'token-2' });
    expect(bodies[2]).not.toHaveProperty('turnstileToken');
    for (const body of bodies) expect(signupRequestSchema.safeParse(body).success).toBe(true);
  });
});

describe('signup resend and verify', () => {
  it('resend returns a ticket for the address the codes went to and maps the cooldown', async () => {
    const answers: unknown[] = [
      { signupId: uuid(900), expiresAt, phoneCode: true },
      { expiresAt, phoneCode: true },
    ];
    const handler = vi.fn((_body: unknown) => answers.shift());
    const fake = createFakeSupabase({
      rpc: { signup_options: OPTIONS },
      functions: { signup: handler },
    });
    const repo = createSupabaseSignupRepository(fake.deps);
    await repo.start(input);
    const ticket = await repo.resend(uuid(900));
    expect(handler.mock.calls[1]?.[0]).toEqual({ action: 'resend', signupId: uuid(900) });
    expect(ticket).toMatchObject({ email: 'kalin.petrov@example.org', delivery: 'email_sms' });
    await expect(repo.resend('signup-1')).rejects.toBeInstanceOf(NotFoundError);
  });

  it('maps the 60 second cooldown and the cap to a conflict', async () => {
    const fake = createFakeSupabase({
      functions: {
        signup: () => httpError(409, { status: 409, key: 'accounts.errors.rateLimited' }),
      },
    });
    const error = await createSupabaseSignupRepository(fake.deps)
      .resend(uuid(900))
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictError);
    expect(error).toMatchObject({ reasonKey: 'accounts.errors.rateLimited' });
  });

  it('verify returns the status on success', async () => {
    const fake = createFakeSupabase({
      functions: { signup: () => ({ verified: true, status: 'active' }) },
    });
    const result = await createSupabaseSignupRepository(fake.deps).verify({
      signupId: uuid(900),
      emailCode: '123456',
      phoneCode: '654321',
    });
    expect(result).toEqual({ status: 'active' });
    expect(fake.calls.find((c) => c.kind === 'function')?.body).toEqual({
      action: 'verify',
      signupId: uuid(900),
      emailCode: '123456',
      phoneCode: '654321',
    });
  });

  it('turns a wrong code into a field error and the fifth into the form error', async () => {
    const answers: unknown[] = [
      { verified: false, error: 'signup.errors.wrongCode', field: 'phoneCode', attemptsLeft: 3 },
      { verified: false, error: 'signup.errors.tooManyAttempts', field: null, attemptsLeft: 0 },
    ];
    const fake = createFakeSupabase({
      rpc: { signup_options: OPTIONS },
      functions: { signup: () => answers.shift() },
    });
    const repo = createSupabaseSignupRepository(fake.deps);
    const verify = { signupId: uuid(900), emailCode: '123456', phoneCode: '000000' };
    const wrong = await repo.verify(verify).catch((e: unknown) => e);
    expect(wrong).toBeInstanceOf(ValidationError);
    expect((wrong as ValidationError).fieldErrors).toEqual({
      phoneCode: 'signup.errors.wrongCode',
    });
    const last = (await repo.verify(verify).catch((e: unknown) => e)) as ValidationError;
    expect(last.fieldErrors).toEqual({});
    expect(last.formErrorKey).toBe('signup.errors.tooManyAttempts');
  });
});

describe('normalizePhone', () => {
  it.each([
    ['+359 88 123 4567', '+359881234567'],
    ['00359881234567', '+359881234567'],
    ['0881234567', '+359881234567'],
    ['(0881) 234-567', '+359881234567'],
    ['881234567', '881234567'],
  ])('%s becomes %s', (typed, expected) => {
    expect(normalizePhone(typed)).toBe(expected);
  });
});
