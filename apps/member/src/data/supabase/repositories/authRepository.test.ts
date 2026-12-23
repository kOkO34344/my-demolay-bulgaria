import { AuthApiError, AuthRetryableFetchError } from '@supabase/supabase-js';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  ForbiddenError,
  NetworkError,
  RateLimitedError,
  UnauthorizedError,
  ValidationError,
} from '@/data/errors';

import { emitSessionEvent, type SessionEvent } from '../session';
import { createFakeSupabase, fail } from '../testing/fakeClient';
import { USER_ID, authSessionFixture, meFixture, subjectFixture } from '../testing/fixtures';
import { createSupabaseAuthRepository } from './authRepository';

afterEach(() => vi.restoreAllMocks());

const withEmail = (email: string) =>
  authSessionFixture(USER_ID, {
    user: {
      id: USER_ID,
      aud: 'authenticated',
      app_metadata: {},
      user_metadata: {},
      created_at: '2026-12-21T10:00:00.000Z',
      email,
    },
  });

type AuthMock = Record<string, ReturnType<typeof vi.fn>>;

/** The fake client has no password or OTP methods; the tests add the ones a flow calls. */
function setup(options: Parameters<typeof createFakeSupabase>[0] = {}) {
  const fake = createFakeSupabase({
    rpc: { my_subject: subjectFixture(), get_me: meFixture() },
    tables: { role_assignments_v: [], special_assignments_v: [] },
    ...options,
  });
  const auth = fake.deps.client.auth as unknown as AuthMock;
  auth.updateUser = vi.fn(() => Promise.resolve({ data: {}, error: null }));
  auth.resetPasswordForEmail = vi.fn(() => Promise.resolve({ data: {}, error: null }));
  auth.verifyOtp = vi.fn(() =>
    Promise.resolve({ data: { session: null, user: null }, error: null }),
  );
  auth.setSession = vi.fn((tokens: object) =>
    Promise.resolve({ data: { session: { ...authSessionFixture(), ...tokens } }, error: null }),
  );
  return { fake, auth, repo: createSupabaseAuthRepository(fake.deps) };
}

const authCalls = (fake: ReturnType<typeof createFakeSupabase>) =>
  fake.calls.filter((c) => c.kind === 'auth').map((c) => (c as { method: string }).method);

describe('changePassword', () => {
  it('re-authenticates with the current password, then updates the password', async () => {
    const { fake, auth, repo } = setup({ auth: { session: withEmail('martin@example.org') } });
    await repo.changePassword({ currentPassword: 'Old!Pass2026', newPassword: 'New!Pass2026' });
    expect(authCalls(fake)).toEqual(['getSession', 'signInWithPassword']);
    expect(
      fake.calls.find((c) => c.kind === 'auth' && c.method === 'signInWithPassword'),
    ).toMatchObject({
      args: { email: 'martin@example.org', password: 'Old!Pass2026' },
    });
    expect(auth.updateUser).toHaveBeenCalledWith({ password: 'New!Pass2026' });
  });

  it('turns a wrong current password into a field error and never updates', async () => {
    const { auth, repo } = setup({
      auth: {
        session: withEmail('martin@example.org'),
        signInWithPassword: () =>
          fail(new AuthApiError('Invalid login credentials', 400, 'invalid_credentials')),
      },
    });
    const error = await repo
      .changePassword({ currentPassword: 'wrong', newPassword: 'New!Pass2026' })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).fieldErrors).toEqual({
      currentPassword: 'common.errors.currentPasswordIncorrect',
    });
    expect(auth.updateUser).not.toHaveBeenCalled();
  });

  it('maps a weak or same new password to a newPassword error', async () => {
    const { auth, repo } = setup({ auth: { session: withEmail('martin@example.org') } });
    auth.updateUser!.mockResolvedValueOnce({
      data: {},
      error: new AuthApiError('weak', 422, 'weak_password'),
    });
    await expect(
      repo.changePassword({ currentPassword: 'a', newPassword: 'b' }),
    ).rejects.toMatchObject({ fieldErrors: { newPassword: 'validation.passwordTooWeak' } });
    const second = setup({ auth: { session: withEmail('martin@example.org') } });
    second.auth.updateUser!.mockResolvedValueOnce({
      data: {},
      error: new AuthApiError('same', 422, 'same_password'),
    });
    await expect(
      second.repo.changePassword({ currentPassword: 'a', newPassword: 'a' }),
    ).rejects.toMatchObject({ fieldErrors: { newPassword: 'validation.passwordSameAsCurrent' } });
  });

  it('is a session_expired error when nobody is signed in', async () => {
    const { repo } = setup({ auth: { session: null } });
    await expect(
      repo.changePassword({ currentPassword: 'a', newPassword: 'b' }),
    ).rejects.toMatchObject({ reason: 'session_expired' });
  });

  it('shows a rate limit as a typed error', async () => {
    const { repo } = setup({
      auth: {
        session: withEmail('martin@example.org'),
        signInWithPassword: () =>
          fail(new AuthApiError('slow down', 429, 'over_request_rate_limit')),
      },
    });
    await expect(
      repo.changePassword({ currentPassword: 'a', newPassword: 'b' }),
    ).rejects.toBeInstanceOf(RateLimitedError);
  });
});

describe('requestPasswordReset', () => {
  it('asks GoTrue for an emailed code and resolves a ticket without a code', async () => {
    const { auth, repo } = setup();
    const before = Date.now();
    const ticket = await repo.requestPasswordReset({ identifier: '  Martin@Example.ORG ' });
    expect(auth.resetPasswordForEmail).toHaveBeenCalledWith('martin@example.org');
    expect(ticket.delivery).toBe('email');
    expect(ticket.simulatedCode).toBeUndefined();
    expect(ticket.identifier).toBe('  Martin@Example.ORG ');
    const minutes = (Date.parse(ticket.expiresAt) - before) / 60_000;
    expect(minutes).toBeGreaterThan(59);
    expect(minutes).toBeLessThanOrEqual(60.1);
  });

  it('resolves the same way whatever GoTrue says about the account (no enumeration)', async () => {
    const { auth, repo } = setup();
    auth.resetPasswordForEmail!.mockResolvedValueOnce({
      data: null,
      error: new AuthApiError('User not found', 400, 'user_not_found'),
    });
    await expect(
      repo.requestPasswordReset({ identifier: 'ghost@example.org' }),
    ).resolves.toMatchObject({
      delivery: 'email',
    });
  });

  it('reports a rate limit and a network failure', async () => {
    const { auth, repo } = setup();
    auth.resetPasswordForEmail!.mockResolvedValueOnce({
      data: null,
      error: new AuthApiError('too many', 429, 'over_email_send_rate_limit'),
    });
    await expect(repo.requestPasswordReset({ identifier: 'a@b.c' })).rejects.toBeInstanceOf(
      RateLimitedError,
    );
    auth.resetPasswordForEmail!.mockResolvedValueOnce({
      data: null,
      error: new AuthRetryableFetchError('offline', 0),
    });
    await expect(repo.requestPasswordReset({ identifier: 'a@b.c' })).rejects.toBeInstanceOf(
      NetworkError,
    );
  });
});

describe('resetPassword', () => {
  const input = { identifier: 'Martin@Example.org', code: '123456', newPassword: 'New!Pass2026' };

  it('verifies the recovery code, sets the password, then signs out locally', async () => {
    const { fake, auth, repo } = setup();
    await repo.resetPassword(input);
    expect(auth.verifyOtp).toHaveBeenCalledWith({
      email: 'martin@example.org',
      token: '123456',
      type: 'recovery',
    });
    expect(auth.updateUser).toHaveBeenCalledWith({ password: 'New!Pass2026' });
    expect(authCalls(fake)).toEqual(['signOut']);
    expect(fake.calls.find((c) => c.kind === 'auth' && c.method === 'signOut')).toMatchObject({
      args: { scope: 'local' },
    });
    expect(auth.verifyOtp!.mock.invocationCallOrder[0]).toBeLessThan(
      auth.updateUser!.mock.invocationCallOrder[0]!,
    );
  });

  it('maps a wrong or expired code to a code field error and sets nothing', async () => {
    const { auth, repo } = setup();
    auth.verifyOtp!.mockResolvedValueOnce({
      data: { session: null, user: null },
      error: new AuthApiError('Token has expired or is invalid', 403, 'otp_expired'),
    });
    await expect(repo.resetPassword(input)).rejects.toMatchObject({
      fieldErrors: { code: 'common.errors.invalidResetCode' },
    });
    expect(auth.updateUser).not.toHaveBeenCalled();
  });

  it('shows the typed refusal of a pending or suspended account', async () => {
    const { auth, repo } = setup();
    auth.verifyOtp!.mockResolvedValueOnce({
      data: { session: null, user: null },
      error: new AuthApiError('account_pending', 403, 'unknown'),
    });
    const error = await repo.resetPassword(input).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ForbiddenError);
    expect((error as ForbiddenError).reason).toBe('account_pending');
  });

  const recoverySession = authSessionFixture(USER_ID, {
    access_token: 'recovery-access',
    refresh_token: 'recovery-refresh',
  });
  const weak = { data: {}, error: new AuthApiError('weak', 422, 'weak_password') };

  it('keeps a used code good for another try when only the new password is refused', async () => {
    const { fake, auth, repo } = setup();
    const clear = vi.spyOn(fake.deps.storage, 'clear');
    auth.verifyOtp!.mockResolvedValueOnce({ data: { session: recoverySession }, error: null });
    auth.updateUser!.mockResolvedValueOnce(weak);
    await expect(repo.resetPassword(input)).rejects.toMatchObject({
      fieldErrors: { newPassword: 'validation.passwordTooWeak' },
    });
    // Nothing of the recovery session stays in storage: a reload never signs anybody in.
    expect(clear).toHaveBeenCalled();

    await repo.resetPassword({ ...input, newPassword: 'Better!Pass2026' });
    expect(auth.verifyOtp).toHaveBeenCalledTimes(1);
    expect(auth.setSession).toHaveBeenCalledWith({
      access_token: 'recovery-access',
      refresh_token: 'recovery-refresh',
    });
    expect(auth.updateUser).toHaveBeenLastCalledWith({ password: 'Better!Pass2026' });
    expect(authCalls(fake)).toEqual(['signOut']);
  });

  it('verifies again for another code or another address', async () => {
    const { auth, repo } = setup();
    auth.verifyOtp!.mockResolvedValue({ data: { session: recoverySession }, error: null });
    auth.updateUser!.mockResolvedValueOnce(weak).mockResolvedValueOnce(weak);
    await repo.resetPassword(input).catch(() => undefined);
    await repo.resetPassword({ ...input, code: '654321' }).catch(() => undefined);
    await repo.resetPassword({ ...input, code: '654321', identifier: 'other@example.org' });
    expect(auth.verifyOtp).toHaveBeenCalledTimes(3);
    expect(auth.setSession).not.toHaveBeenCalled();
  });

  it('ends the recovery session when the refusal is not about the password', async () => {
    const { fake, auth, repo } = setup();
    auth.verifyOtp!.mockResolvedValue({ data: { session: recoverySession }, error: null });
    auth.updateUser!.mockResolvedValueOnce({
      data: {},
      error: new AuthApiError('account_suspended', 403, 'unknown'),
    });
    await expect(repo.resetPassword(input)).rejects.toBeInstanceOf(ForbiddenError);
    expect(authCalls(fake)).toContain('signOut');
    await repo.resetPassword(input);
    expect(auth.verifyOtp).toHaveBeenCalledTimes(2);
  });
});

describe('onSessionEvent', () => {
  it('reports sign-outs it did not cause and refreshes with the user id', () => {
    const { fake, repo } = setup();
    const events: SessionEvent[] = [];
    const stop = repo.onSessionEvent!((e) => events.push(e));
    fake.emitAuthEvent('SIGNED_OUT', null);
    fake.emitAuthEvent('TOKEN_REFRESHED', authSessionFixture('other-user'));
    fake.emitAuthEvent('SIGNED_IN', authSessionFixture(USER_ID));
    expect(events).toEqual([{ type: 'signed_out' }, { type: 'refreshed', userId: 'other-user' }]);
    stop();
    fake.emitAuthEvent('SIGNED_OUT', null);
    expect(events).toHaveLength(2);
  });

  it('forwards the session layer events (a locked account)', () => {
    const { repo } = setup();
    const events: SessionEvent[] = [];
    const stop = repo.onSessionEvent!((e) => events.push(e));
    emitSessionEvent({ type: 'account_inactive' });
    expect(events).toEqual([{ type: 'account_inactive' }]);
    stop();
    emitSessionEvent({ type: 'account_inactive' });
    expect(events).toHaveLength(1);
  });

  it('does not report the sign-out of its own logout', async () => {
    const { fake, repo } = setup();
    const events: SessionEvent[] = [];
    const stop = repo.onSessionEvent!((e) => events.push(e));
    const auth = fake.deps.client.auth as unknown as AuthMock;
    const original = auth.signOut as unknown as (a?: unknown) => Promise<unknown>;
    auth.signOut = vi.fn(async (args?: unknown) => {
      const result = await original(args);
      fake.emitAuthEvent('SIGNED_OUT', null);
      return result;
    });
    await repo.logout();
    expect(events).toEqual([]);
    stop();
  });
});

describe('login refusals', () => {
  it.each([
    ['account_pending', 'account_pending'],
    ['account_suspended', 'account_suspended'],
    ['account_expelled', 'account_expelled'],
  ])('%s is a typed forbidden error', async (message, reason) => {
    const { repo } = setup({
      auth: {
        session: null,
        signInWithPassword: () => fail(new AuthApiError(message, 403, 'unknown')),
      },
    });
    const error = await repo
      .login({ username: 'a@b.c', password: 'pw', remember: false })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ForbiddenError);
    expect((error as ForbiddenError).reason).toBe(reason);
  });

  it('an unknown email and a wrong password are the same generic error', async () => {
    const { repo } = setup({
      auth: {
        session: null,
        signInWithPassword: () =>
          fail(new AuthApiError('Invalid login credentials', 400, 'invalid_credentials')),
      },
    });
    await expect(
      repo.login({ username: 'ghost@example.org', password: 'pw', remember: false }),
    ).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it('a 429 keeps the rate limit with its wait', async () => {
    const { repo } = setup({
      auth: {
        session: null,
        signInWithPassword: () =>
          fail(new AuthApiError('Retry in 42 seconds', 429, 'over_request_rate_limit')),
      },
    });
    const error = await repo
      .login({ username: 'a@b.c', password: 'pw', remember: false })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RateLimitedError);
    expect((error as RateLimitedError).retryAfterSeconds).toBe(42);
  });
});

describe('getSession of a pending parent (restricted session)', () => {
  it('keeps the session: the token hook only issues one to a parent whose child awaits consent', async () => {
    const { fake, repo } = setup({
      rpc: {
        my_subject: subjectFixture({ memberType: 'parent', accountStatus: 'pending' }),
        get_me: meFixture({ memberType: 'parent' }),
        my_parent_children: [],
      },
    });
    const session = await repo.getSession();
    expect(session?.subject).toMatchObject({ memberType: 'parent', accountStatus: 'pending' });
    expect(authCalls(fake)).not.toContain('signOut');
  });

  it('still ends the session of any other pending account', async () => {
    const { fake, repo } = setup({
      rpc: { my_subject: subjectFixture({ accountStatus: 'pending' }), get_me: meFixture() },
    });
    await expect(repo.getSession()).resolves.toBeNull();
    expect(authCalls(fake)).toContain('signOut');
  });
});

describe('getSession of a locked account', () => {
  it('ends the stored session and says why', async () => {
    const { fake, repo } = setup({
      rpc: { my_subject: subjectFixture({ accountStatus: 'suspended' }), get_me: meFixture() },
    });
    const events: SessionEvent[] = [];
    const stop = repo.onSessionEvent!((event) => events.push(event));
    await expect(repo.getSession()).resolves.toBeNull();
    stop();
    expect(authCalls(fake)).toContain('signOut');
    expect(events).toContainEqual({ type: 'account_inactive' });
  });
});

describe('two-step sign-in', () => {
  const STATUS = { required: true, enforced: true, enrolled: true, level: 'aal1' };

  function withMfa(rpcStatus = STATUS) {
    const ctx = setup({
      rpc: { my_subject: subjectFixture(), get_me: meFixture(), mfa_status: rpcStatus },
    });
    const mfa = {
      getAuthenticatorAssuranceLevel: vi.fn(() =>
        Promise.resolve({ data: { currentLevel: 'aal1', nextLevel: 'aal2' }, error: null }),
      ),
      listFactors: vi.fn(() =>
        Promise.resolve({
          data: {
            all: [{ id: 'old', factor_type: 'totp', status: 'unverified' }],
            totp: [{ id: 'f-verified', factor_type: 'totp', status: 'verified' }],
          },
          error: null,
        }),
      ),
      unenroll: vi.fn(() => Promise.resolve({ data: {}, error: null })),
      enroll: vi.fn(() =>
        Promise.resolve({
          data: {
            id: 'f-new',
            totp: {
              qr_code: 'data:image/svg+xml;utf8,<svg/>',
              secret: 'SECRET',
              uri: 'otpauth://x',
            },
          },
          error: null,
        }),
      ),
      challengeAndVerify: vi.fn(() => Promise.resolve({ data: {}, error: null })),
    };
    ctx.auth.mfa = mfa as unknown as ReturnType<typeof vi.fn>;
    return { ...ctx, mfa };
  }

  it('reads the state from the database status and the level of the session from GoTrue', async () => {
    const { repo } = withMfa();
    expect(await repo.getMfaState()).toEqual(STATUS);
  });

  it('reports aal2 when GoTrue says the session is at aal2', async () => {
    const { repo, mfa } = withMfa();
    mfa.getAuthenticatorAssuranceLevel.mockResolvedValueOnce({
      data: { currentLevel: 'aal2', nextLevel: 'aal2' },
      error: null,
    });
    expect((await repo.getMfaState()).level).toBe('aal2');
  });

  it('starts an enrolment: drops an unfinished attempt, then enrols a TOTP factor', async () => {
    const { repo, mfa } = withMfa();
    const enrolment = await repo.startMfaEnrolment();
    expect(mfa.unenroll).toHaveBeenCalledWith({ factorId: 'old' });
    expect(mfa.enroll).toHaveBeenCalledWith({ factorType: 'totp', issuer: 'My DeMolay Bulgaria' });
    expect(enrolment).toEqual({
      factorId: 'f-new',
      qrCode: 'data:image/svg+xml;utf8,<svg/>',
      secret: 'SECRET',
      uri: 'otpauth://x',
    });
  });

  it('verifies the first code against the new factor', async () => {
    const { repo, mfa } = withMfa();
    await repo.verifyMfaEnrolment('f-new', ' 123456 ');
    expect(mfa.challengeAndVerify).toHaveBeenCalledWith({ factorId: 'f-new', code: '123456' });
  });

  it('challenges the verified factor of the user', async () => {
    const { repo, mfa } = withMfa();
    await repo.challengeMfa('654321');
    expect(mfa.challengeAndVerify).toHaveBeenCalledWith({ factorId: 'f-verified', code: '654321' });
  });

  it('turns a refused code into the typed validation error', async () => {
    const { repo, mfa } = withMfa();
    mfa.challengeAndVerify.mockResolvedValueOnce({
      data: null,
      error: new AuthApiError('Invalid TOTP code entered', 400, 'mfa_verification_failed'),
    } as never);
    const error = await repo.challengeMfa('000000').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).fieldErrors).toEqual({ code: 'mfa.errors.invalidCode' });
  });
});
