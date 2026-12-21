import {
  ForbiddenError,
  NetworkError,
  RateLimitedError,
  UnauthorizedError,
  ValidationError,
  isAppError,
} from '@/data/errors';
import type { AuthRepository } from '@/data/repositories';
import type { Session } from '@/domain';

import { toSupabaseError } from '../errors';
import type { SupabaseDeps } from '../rpc';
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
        return await assembleSession(deps, data.session);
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
      const verified = await client.auth.verifyOtp({
        email,
        token: input.code.trim(),
        type: 'recovery',
      });
      if (verified.error) throw toSupabaseError(verified.error);
      const { error } = await client.auth.updateUser({ password: input.newPassword });
      // The recovery session is only for this change: it ends here, on success or not.
      await endLocalSession(deps);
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
