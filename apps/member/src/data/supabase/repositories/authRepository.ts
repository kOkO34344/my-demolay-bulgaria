import { ForbiddenError, NotImplementedError, UnauthorizedError, isAppError } from '@/data/errors';
import type { AuthRepository } from '@/data/repositories';
import type { Session } from '@/domain';

import { toSupabaseError } from '../errors';
import type { SupabaseDeps } from '../rpc';
import { assembleSession, emitSessionEvent } from '../session';

/** Ends the local session: GoTrue's local sign-out, both storages and the signed-URL cache. */
export async function endLocalSession(deps: SupabaseDeps): Promise<void> {
  try {
    await deps.client.auth.signOut({ scope: 'local' });
  } catch {
    /* an already-missing session is fine */
  }
  deps.storage.clear();
  deps.signer.clear();
}

const LOCKED_REASONS = new Set([
  'account_inactive',
  'account_pending',
  'account_suspended',
  'account_expelled',
]);

/**
 * Sign-in, sign-out and the current session (the shell set of M4a.3). The password flows
 * (`changePassword`, `requestPasswordReset`, `resetPassword`) and `onSessionEvent` are M4a.5's.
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

    changePassword: () => Promise.reject(new NotImplementedError('auth.changePassword')),
    requestPasswordReset: () =>
      Promise.reject(new NotImplementedError('auth.requestPasswordReset')),
    resetPassword: () => Promise.reject(new NotImplementedError('auth.resetPassword')),

    // Prototype-only feature: there is no demo role switcher against a real backend.
    switchDemoRole: () => Promise.reject(new ForbiddenError('demo_mode_disabled')),
  };
}
