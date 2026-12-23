import type { Session as AuthSession } from '@supabase/supabase-js';

import {
  ForbiddenError,
  NetworkError,
  RateLimitedError,
  UnauthorizedError,
  ValidationError,
  isAppError,
} from '@/data/errors';
import type { AuthRepository } from '@/data/repositories';
import { isRestrictedSession } from '@/auth/policy';
import type { MfaEnrolment, MfaState, Session } from '@/domain';

import { mfaStatusSchema } from '@db/contracts/accounts';

import { toSupabaseError } from '../errors';
import { callRpc, type SupabaseDeps } from '../rpc';
import { toIsoDateTime } from '../dto';
import { assembleSession, emitSessionEvent, subscribeSessionEvents } from '../session';

/** How long a reset code lives (the GoTrue recovery OTP: 60 minutes, M4a decision 17). */
const RESET_CODE_MINUTES = 60;

/**
 * Own sign-outs in flight. GoTrue announces every sign-out, ours included; the app must hear only
 * the ones it did not cause (another tab, a refused refresh), or each logout would look like a
 * session that was cut short.
 */
let ownSignOuts = 0;

/** Ends the local session: GoTrue's local sign-out, both storages and the signed-URL cache. */
export async function endLocalSession(deps: SupabaseDeps): Promise<void> {
  ownSignOuts += 1;
  try {
    await deps.client.auth.signOut({ scope: 'local' });
  } catch {
    /* an already-missing session is fine */
  } finally {
    ownSignOuts -= 1;
  }
  deps.storage.clear();
  deps.signer.clear();
}

const normalizeEmail = (value: string): string => value.trim().toLowerCase();

const LOCKED_REASONS = new Set([
  'account_inactive',
  'account_pending',
  'account_suspended',
  'account_expelled',
]);

/**
 * Sign-in, sign-out and the current session (M4a.3), the password flows and the session events
 * (M4a.5). No sign-in audit rows are written (decision 35).
 */
export function createSupabaseAuthRepository(deps: SupabaseDeps): AuthRepository {
  const { client } = deps;

  /**
   * A reset code works once. When GoTrue accepts the code but refuses the new password, the session
   * the code opened is kept here (in memory only, never in storage) so that the next try with the
   * same code sets the password without asking for a new email.
   */
  let recovery: { email: string; code: string; session: AuthSession } | null = null;

  /** Opens the recovery session: the one kept from the last try, or a new one from the code. */
  async function openRecovery(email: string, code: string): Promise<AuthSession | null> {
    const kept = recovery;
    recovery = null;
    if (kept && kept.email === email && kept.code === code) {
      const { access_token, refresh_token } = kept.session;
      const { data, error } = await client.auth.setSession({ access_token, refresh_token });
      if (!error && data.session) return data.session;
      const mapped = toSupabaseError(error ?? new Error('no session'));
      if (mapped instanceof NetworkError) {
        recovery = kept;
        throw mapped;
      }
    }
    const { data, error } = await client.auth.verifyOtp({ email, token: code, type: 'recovery' });
    if (error) throw toSupabaseError(error);
    return data.session;
  }

  return {
    async login(input) {
      // The field carries the email address (GoTrue signs in by email; M4a decision 3).
      const email = input.username.trim().toLowerCase();
      deps.storage.setRemember(input.remember);
      const { data, error } = await client.auth.signInWithPassword({
        email,
        password: input.password,
      });
      if (error || !data.session) {
        deps.storage.clear();
        throw toSupabaseError(error ?? new Error('no session'), undefined, { signIn: true });
      }
      try {
        return await assembleSession(deps, data.session);
      } catch (cause) {
        // A refused or half-built session must leave nothing behind.
        await endLocalSession(deps);
        throw cause;
      }
    },

    async logout() {
      await endLocalSession(deps);
    },

    async getSession(): Promise<Session | null> {
      const { data, error } = await client.auth.getSession();
      if (error) {
        const mapped = toSupabaseError(error);
        if (mapped instanceof ForbiddenError && LOCKED_REASONS.has(mapped.reason)) {
          await endLocalSession(deps);
          emitSessionEvent({ type: 'account_inactive' });
          return null;
        }
        if (mapped instanceof UnauthorizedError) {
          await endLocalSession(deps);
          return null;
        }
        throw mapped;
      }
      if (!data.session) return null;
      try {
        const session = await assembleSession(deps, data.session);
        // The session reads work for a locked account too, until its token is refused a refresh.
        // A pending parent holds a restricted session: the access-token hook lets only a parent
        // with a child waiting for their consent through, and the screens show nothing else.
        if (session.subject.accountStatus !== 'active' && !isRestrictedSession(session.subject)) {
          throw new ForbiddenError('account_inactive');
        }
        return session;
      } catch (cause) {
        if (
          isAppError(cause) &&
          cause instanceof ForbiddenError &&
          LOCKED_REASONS.has(cause.reason)
        ) {
          await endLocalSession(deps);
          emitSessionEvent({ type: 'account_inactive' });
          return null;
        }
        if (isAppError(cause) && cause instanceof UnauthorizedError) {
          await endLocalSession(deps);
          return null;
        }
        throw cause;
      }
    },

    async changePassword(input) {
      const { data } = await client.auth.getSession();
      const email = data.session?.user.email;
      if (!email) throw new UnauthorizedError('session_expired');

      // Re-authenticate first: the fresh session needs no reauthentication nonce from GoTrue.
      const reauth = await client.auth.signInWithPassword({
        email,
        password: input.currentPassword,
      });
      if (reauth.error || !reauth.data.session) {
        const mapped = toSupabaseError(reauth.error ?? new Error('no session'), undefined, {
          signIn: true,
        });
        if (mapped instanceof UnauthorizedError && mapped.reason === 'invalid_credentials') {
          throw new ValidationError({ currentPassword: 'common.errors.currentPasswordIncorrect' });
        }
        throw mapped;
      }

      const { error } = await client.auth.updateUser({ password: input.newPassword });
      if (error) throw toSupabaseError(error);
    },

    async requestPasswordReset(input) {
      const email = normalizeEmail(input.identifier);
      const { error } = await client.auth.resetPasswordForEmail(email);
      if (error) {
        // An unknown address, a pending account or a mail failure all look the same from outside
        // (no account enumeration); only "slow down" and "no network" are worth telling.
        const mapped = toSupabaseError(error);
        if (mapped instanceof RateLimitedError || mapped instanceof NetworkError) throw mapped;
      }
      return {
        identifier: input.identifier,
        delivery: 'email',
        expiresAt: toIsoDateTime(Date.now() + RESET_CODE_MINUTES * 60_000),
      };
    },

    async resetPassword(input) {
      const email = normalizeEmail(input.identifier);
      const code = input.code.trim();
      // Whatever happens, the recovery session must not outlive this tab.
      deps.storage.setRemember(false);
      const session = await openRecovery(email, code);
      const { error } = await client.auth.updateUser({ password: input.newPassword });
      if (!error) {
        // The recovery session is only for this change.
        await endLocalSession(deps);
        return;
      }
      const mapped = toSupabaseError(error);
      const canRetry =
        mapped instanceof ValidationError ||
        mapped instanceof NetworkError ||
        mapped instanceof RateLimitedError;
      if (canRetry && session) {
        recovery = { email, code, session };
        deps.storage.clear();
      } else {
        await endLocalSession(deps);
      }
      throw mapped;
    },

    async getMfaState(): Promise<MfaState> {
      const status = await callRpc(deps, 'mfa_status', {}, { contract: mfaStatusSchema });
      // The session's own level is read from GoTrue: it knows the level the stored token was issued at.
      const { data, error } = await client.auth.mfa.getAuthenticatorAssuranceLevel();
      if (error) throw toSupabaseError(error);
      return {
        required: status.required,
        enforced: status.enforced,
        enrolled: status.enrolled,
        level: data.currentLevel === 'aal2' ? 'aal2' : 'aal1',
      };
    },

    async startMfaEnrolment(): Promise<MfaEnrolment> {
      // An attempt that was never finished would block a new one with the same name: drop it first.
      const factors = await client.auth.mfa.listFactors();
      if (factors.error) throw toSupabaseError(factors.error);
      for (const factor of factors.data.all) {
        if (factor.factor_type === 'totp' && factor.status === 'unverified') {
          await client.auth.mfa.unenroll({ factorId: factor.id });
        }
      }
      const { data, error } = await client.auth.mfa.enroll({
        factorType: 'totp',
        issuer: 'My DeMolay Bulgaria',
      });
      if (error) throw toSupabaseError(error);
      return {
        factorId: data.id,
        qrCode: data.totp.qr_code,
        secret: data.totp.secret,
        uri: data.totp.uri,
      };
    },

    async verifyMfaEnrolment(factorId, code) {
      const { error } = await client.auth.mfa.challengeAndVerify({ factorId, code: code.trim() });
      if (error) throw toSupabaseError(error);
    },

    async challengeMfa(code) {
      const factors = await client.auth.mfa.listFactors();
      if (factors.error) throw toSupabaseError(factors.error);
      const factor = factors.data.totp[0];
      if (!factor) throw new UnauthorizedError('session_expired');
      const { error } = await client.auth.mfa.challengeAndVerify({
        factorId: factor.id,
        code: code.trim(),
      });
      if (error) throw toSupabaseError(error);
    },

    onSessionEvent(listener) {
      const unsubscribeLocal = subscribeSessionEvents(listener);
      const { data } = client.auth.onAuthStateChange((event, authSession) => {
        if (event === 'SIGNED_OUT' && ownSignOuts === 0) listener({ type: 'signed_out' });
        else if (event === 'TOKEN_REFRESHED' && authSession) {
          listener({ type: 'refreshed', userId: authSession.user.id });
        }
      });
      return () => {
        unsubscribeLocal();
        data.subscription.unsubscribe();
      };
    },

    // Prototype-only feature: there is no demo role switcher against a real backend.
    switchDemoRole: () => Promise.reject(new ForbiddenError('demo_mode_disabled')),
  };
}
