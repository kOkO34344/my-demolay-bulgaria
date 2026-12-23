import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect, useSyncExternalStore } from 'react';

import type { SessionEvent } from '@/data/repositories/authRepository';
import { repositories } from '@/data/registry';
import type {
  LoginInput,
  PasswordChangeInput,
  PasswordResetInput,
  PasswordResetRequestInput,
  DemoPersonaId,
  MfaEnrolment,
  MfaState,
  Session,
} from '@/domain';

import { queryKeys } from './queryKeys';
import { invalidateDomains, type QueryOptions } from './utils';

const isNotAuthQuery = (key: readonly unknown[]): boolean => key[1] !== 'auth';

/** Drops every cached query except the session (used on sign-in / sign-out). */
function dropUserData(client: QueryClient): void {
  client.removeQueries({ predicate: (q) => isNotAuthQuery(q.queryKey) });
  // The two-step state belongs to one sign-in: the next person must not inherit it.
  client.removeQueries({ queryKey: queryKeys.auth.mfa() });
}

// ---- a session that ended without the user asking -----------------------------------------------

let sessionEnded = false;
const endListeners = new Set<() => void>();

function setSessionEnded(value: boolean): void {
  if (sessionEnded === value) return;
  sessionEnded = value;
  for (const listener of endListeners) listener();
}

/** True from the moment a session was cut short until somebody signs in again. */
export function useSessionEnded(): boolean {
  return useSyncExternalStore(
    (listener) => {
      endListeners.add(listener);
      return () => endListeners.delete(listener);
    },
    () => sessionEnded,
    () => sessionEnded,
  );
}

/** Forgets a past session end (a person signed in again). */
export function clearSessionEnded(): void {
  setSessionEnded(false);
}

/**
 * Ends the session the user did not end: a refresh the server refused, a sign-out in another tab,
 * an account locked while signed in. Empties the session and every cached query, and marks the end
 * so the signed-out screens can say what happened. Does nothing (and returns false) when nobody is
 * signed in.
 */
export function endSessionUnexpectedly(client: QueryClient): boolean {
  if (!client.getQueryData(queryKeys.auth.session())) return false;
  setSessionEnded(true);
  client.setQueryData(queryKeys.auth.session(), null);
  dropUserData(client);
  return true;
}

/**
 * Ends a session the server refuses (a locked account, an expired session) and also signs out in
 * the session layer: with the tokens left in storage, a reload would show the member area again.
 * Not used for the session events: there the tokens are gone already, or belong to somebody else.
 */
export function endRefusedSession(client: QueryClient): void {
  if (!endSessionUnexpectedly(client)) return;
  repositories.auth.logout().catch(() => undefined);
}

/**
 * Listens to the session layer (`onSessionEvent`, adapters that have it) and ends the session when
 * it was cut short. A refresh for another user id counts as an end too: somebody else signed in
 * from another tab. Mock sessions never emit events.
 */
export function useAuthEvents(onEvent?: (event: SessionEvent) => void): void {
  const client = useQueryClient();
  useEffect(() => {
    let active = true;
    // The registry wraps every method in an async function, so the unsubscribe function arrives
    // as a promise; the subscription itself is made synchronously.
    const subscription: unknown = repositories.auth.onSessionEvent?.((event) => {
      if (!active) return;
      if (event.type === 'signed_out' || event.type === 'account_inactive') {
        endSessionUnexpectedly(client);
      } else {
        const current = client.getQueryData<Session | null>(queryKeys.auth.session());
        if (current && current.user.id !== event.userId) endSessionUnexpectedly(client);
      }
      onEvent?.(event);
    });
    return () => {
      active = false;
      void Promise.resolve(subscription).then((unsubscribe) => {
        if (typeof unsubscribe === 'function') (unsubscribe as () => void)();
      });
    };
  }, [client, onEvent]);
}

/** Current session (null when signed out). Key: queryKeys.auth.session(). Prefer `useAuth()` in UI. */
export function useSession(options?: QueryOptions<Session | null>) {
  return useQuery({
    queryKey: queryKeys.auth.session(),
    queryFn: () => repositories.auth.getSession(),
    staleTime: Infinity,
    ...options,
  });
}

/** Sign in. On success the session is cached and any previous user's data is dropped. */
export function useLogin() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: LoginInput) => repositories.auth.login(input),
    onSuccess: (session) => {
      dropUserData(client);
      clearSessionEnded();
      client.setQueryData(queryKeys.auth.session(), session);
    },
  });
}

/** Sign out. Clears all cached user data even if the request fails. */
export function useLogout() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => repositories.auth.logout(),
    onSettled: () => {
      client.setQueryData(queryKeys.auth.session(), null);
      dropUserData(client);
    },
  });
}

export function useChangePassword() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: PasswordChangeInput) => repositories.auth.changePassword(input),
    // Changing the password signs in again, which drops the session back to aal1.
    onSuccess: async () => {
      await invalidateDomains(client, ['audit']);
      await client.invalidateQueries({ queryKey: queryKeys.auth.mfa() });
    },
  });
}

/** Simulated recovery: resolves with the on-screen code (no email). */
export function useRequestPasswordReset() {
  return useMutation({
    mutationFn: (input: PasswordResetRequestInput) => repositories.auth.requestPasswordReset(input),
  });
}

export function useResetPassword() {
  return useMutation({
    mutationFn: (input: PasswordResetInput) => repositories.auth.resetPassword(input),
  });
}

/**
 * Demo role switcher (prototype only). Updates the session subject immediately and resets every
 * other query so navigation, permissions and visible data refresh for the new role.
 */
export function useSwitchDemoRole() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (persona: DemoPersonaId | null) => repositories.auth.switchDemoRole(persona),
    onSuccess: async (session) => {
      client.setQueryData(queryKeys.auth.session(), session);
      await client.resetQueries({ predicate: (q) => isNotAuthQuery(q.queryKey) });
    },
  });
}

// ---- two-step sign-in ----------------------------------------------------------------------------

/** What the app must ask after the password step (key: queryKeys.auth.mfa()). Only run when signed in. */
export function useMfaState(enabled: boolean) {
  return useQuery<MfaState>({
    queryKey: queryKeys.auth.mfa(),
    queryFn: () => repositories.auth.getMfaState(),
    enabled,
    staleTime: Infinity,
    retry: 1,
  });
}

/** The session moved to aal2: every grant changed, so what was cached under the old level is dropped. */
async function afterSecondStep(client: QueryClient): Promise<void> {
  await client.invalidateQueries({ queryKey: queryKeys.auth.mfa() });
  await client.resetQueries({ predicate: (q) => isNotAuthQuery(q.queryKey) });
}

/** Starts enrolling an authenticator app (QR image and secret). */
export function useStartMfaEnrolment() {
  return useMutation<MfaEnrolment>({ mutationFn: () => repositories.auth.startMfaEnrolment() });
}

/** Finishes the enrolment with the first code. */
export function useVerifyMfaEnrolment() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { factorId: string; code: string }) =>
      repositories.auth.verifyMfaEnrolment(input.factorId, input.code),
    onSuccess: () => afterSecondStep(client),
  });
}

/** The code step after the password. */
export function useChallengeMfa() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (code: string) => repositories.auth.challengeMfa(code),
    onSuccess: () => afterSecondStep(client),
  });
}
