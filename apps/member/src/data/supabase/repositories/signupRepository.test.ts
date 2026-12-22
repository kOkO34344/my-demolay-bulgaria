import { describe, expect, it } from 'vitest';

import { signupOptionsSchema } from '@db/contracts/accounts';

import { ApiUnavailableError, ConflictError, NotFoundError, ValidationError } from '@/data/errors';
import type { SignupInput } from '@/domain';

import { createFakeSupabase, functionHttpError } from '../testing/fakeClient';
import { contractFixture, NOW_ISO, uuid } from '../testing/fixtures';
import { createSupabaseSignupRepository } from './signupRepository';

const SIGNUP = uuid(950);
const input: SignupInput = {
  memberType: 'active',
  firstName: 'Ana',
  lastName: 'Petrova',
  email: 'ana@example.org',
  phone: '+359000111222',
  birthDate: '2010-05-05',
  chapterId: uuid(100),
  demId: 'DEM-1',
  childDemId: null,
  password: 'Strong!Pass2026',
  consents: { privacy: true, terms: true, photo: false },
  invitationToken: 'tok',
  language: 'bg',
};

const verifyInput = { signupId: SIGNUP, emailCode: '123456', phoneCode: '654321' };

describe('signup', () => {
  it('reads the options anonymously through the RPC', async () => {
    const options = contractFixture(signupOptionsSchema, {
      chapters: [{ id: uuid(100), name: { en: 'Sofia', bg: 'София' } }],
      consentVersions: { privacy: '1', terms: '1', photo: '1' },
    });
    const fake = createFakeSupabase({ rpc: { signup_options: options } });
    expect(await createSupabaseSignupRepository(fake.deps).options()).toEqual(options);
  });

  it('start invokes the function with the input and returns a ticket with no codes', async () => {
    const fake = createFakeSupabase({
      functions: { signup: () => ({ signupId: SIGNUP, expiresAt: NOW_ISO }) },
    });
    const ticket = await createSupabaseSignupRepository(fake.deps).start(input);
    expect(ticket).toEqual({
      signupId: SIGNUP,
      email: 'ana@example.org',
      phone: '+359000111222',
      delivery: 'email_sms',
      expiresAt: NOW_ISO,
    });
    const call = fake.calls.find((c) => c.kind === 'function');
    expect(call).toMatchObject({
      name: 'signup',
      body: {
        action: 'start',
        input: { language: 'bg', invitationToken: 'tok', email: 'ana@example.org' },
      },
    });
  });

  it('is "not connected yet" when the function is missing or disabled', async () => {
    const missing = createFakeSupabase();
    await expect(createSupabaseSignupRepository(missing.deps).start(input)).rejects.toBeInstanceOf(
      ApiUnavailableError,
    );
    const off = createFakeSupabase({ env: { functionsEnabled: false } });
    await expect(createSupabaseSignupRepository(off.deps).start(input)).rejects.toBeInstanceOf(
      ApiUnavailableError,
    );
  });

  it('resend keeps the email and phone and maps the cooldown to a conflict', async () => {
    let calls = 0;
    const fake = createFakeSupabase({
      functions: {
        signup: (body) => {
          const action = (body as { action: string }).action;
          if (action === 'start') return { signupId: SIGNUP, expiresAt: NOW_ISO };
          calls += 1;
          if (calls === 1) return { expiresAt: '2026-12-21T11:00:00.000Z' };
          return functionHttpError(409, {
            error: { status: 409, key: 'accounts.errors.rateLimited' },
          });
        },
      },
    });
    const repo = createSupabaseSignupRepository(fake.deps);
    await repo.start(input);
    const next = await repo.resend(SIGNUP);
    expect(next).toMatchObject({ email: 'ana@example.org', expiresAt: '2026-12-21T11:00:00.000Z' });
    const again = await repo.resend(SIGNUP).catch((e: unknown) => e);
    expect(again).toBeInstanceOf(ConflictError);
    expect((again as ConflictError).reasonKey).toBe('accounts.errors.rateLimited');
    await expect(repo.resend('nope')).rejects.toBeInstanceOf(NotFoundError);
  });

  it('verify returns the status, or the typed wrong-code and too-many-attempts errors', async () => {
    const answers: unknown[] = [
      { verified: true, status: 'pending_verification' },
      { verified: false, error: 'signup.errors.wrongCode', field: 'emailCode', attemptsLeft: 4 },
      { verified: false, error: 'signup.errors.wrongCode', field: null, attemptsLeft: 3 },
      { verified: false, error: 'signup.errors.tooManyAttempts', field: null, attemptsLeft: 0 },
    ];
    const fake = createFakeSupabase({ functions: { signup: () => answers.shift() } });
    const repo = createSupabaseSignupRepository(fake.deps);
    expect(await repo.verify(verifyInput)).toEqual({ status: 'pending_verification' });
    const field = await repo.verify(verifyInput).catch((e: unknown) => e);
    expect((field as ValidationError).fieldErrors).toEqual({
      emailCode: 'signup.errors.wrongCode',
    });
    const form = await repo.verify(verifyInput).catch((e: unknown) => e);
    expect((form as ValidationError).formErrorKey).toBe('signup.errors.wrongCode');
    const last = await repo.verify(verifyInput).catch((e: unknown) => e);
    expect(last).toBeInstanceOf(ValidationError);
    expect((last as ValidationError).formErrorKey).toBe('signup.errors.tooManyAttempts');
  });
});
