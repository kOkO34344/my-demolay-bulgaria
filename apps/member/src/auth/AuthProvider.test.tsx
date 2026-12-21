import { act } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createQueryClient } from '@/app/queryClient';
import { ForbiddenError, UnauthorizedError } from '@/data/errors';
import { clearSessionEnded, useSessionEnded } from '@/data/hooks/auth';
import { queryKeys } from '@/data/hooks/queryKeys';
import { repositories } from '@/data/registry';
import type { SessionEvent } from '@/data/repositories/authRepository';
import { renderWithProviders, screen } from '@/test';

function Probe() {
  const ended = useSessionEnded();
  return <p>{ended ? 'session ended' : 'session live'}</p>;
}

/** The mock has no session events; the test plays the part of the Supabase adapter. */
function installEvents() {
  const unsubscribe = vi.fn();
  let listener: ((event: SessionEvent) => void) | null = null;
  repositories.auth.onSessionEvent = (next) => {
    listener = next;
    return unsubscribe;
  };
  return { unsubscribe, emit: (event: SessionEvent) => act(() => listener?.(event)) };
}

afterEach(() => {
  delete repositories.auth.onSessionEvent;
  clearSessionEnded();
});

describe('AuthProvider and session events', () => {
  it('empties the session and marks the end when another tab signs out', () => {
    const events = installEvents();
    const { queryClient } = renderWithProviders(<Probe />);
    queryClient.setQueryData(queryKeys.members.all, 'cached');
    expect(screen.getByText('session live')).toBeInTheDocument();

    events.emit({ type: 'signed_out' });

    expect(queryClient.getQueryData(queryKeys.auth.session())).toBeNull();
    expect(queryClient.getQueryData(queryKeys.members.all)).toBeUndefined();
    expect(screen.getByText('session ended')).toBeInTheDocument();
  });

  it('ends the session when the account was locked meanwhile', () => {
    const events = installEvents();
    const { queryClient } = renderWithProviders(<Probe />);
    events.emit({ type: 'account_inactive' });
    expect(queryClient.getQueryData(queryKeys.auth.session())).toBeNull();
    expect(screen.getByText('session ended')).toBeInTheDocument();
  });

  it('ends the session when a refresh belongs to another user, and keeps it for the same user', () => {
    const events = installEvents();
    const { queryClient, session } = renderWithProviders(<Probe />);
    events.emit({ type: 'refreshed', userId: session!.user.id });
    expect(queryClient.getQueryData(queryKeys.auth.session())).not.toBeNull();
    expect(screen.getByText('session live')).toBeInTheDocument();

    events.emit({ type: 'refreshed', userId: 'someone-else' });
    expect(queryClient.getQueryData(queryKeys.auth.session())).toBeNull();
    expect(screen.getByText('session ended')).toBeInTheDocument();
  });

  it('is not a session end when nobody was signed in', () => {
    const events = installEvents();
    renderWithProviders(<Probe />, { persona: null });
    events.emit({ type: 'signed_out' });
    expect(screen.getByText('session live')).toBeInTheDocument();
  });

  it('unsubscribes when it unmounts', async () => {
    const events = installEvents();
    const { unmount } = renderWithProviders(<Probe />);
    unmount();
    await act(() => Promise.resolve());
    expect(events.unsubscribe).toHaveBeenCalled();
  });
});

describe('the query client', () => {
  it.each([
    ['account_inactive', new ForbiddenError('account_inactive')],
    ['session_expired', new UnauthorizedError('session_expired')],
  ])('ends the session when a query fails with %s', async (_name, error) => {
    const client = createQueryClient();
    client.setQueryData(queryKeys.auth.session(), { user: { id: 'u' } });
    await client
      .fetchQuery({ queryKey: queryKeys.members.all, queryFn: () => Promise.reject(error) })
      .catch(() => undefined);
    expect(client.getQueryData(queryKeys.auth.session())).toBeNull();
    clearSessionEnded();
  });

  it('keeps the session for other failures', async () => {
    const client = createQueryClient();
    client.setQueryData(queryKeys.auth.session(), { user: { id: 'u' } });
    await client
      .fetchQuery({
        queryKey: queryKeys.members.all,
        queryFn: () => Promise.reject(new ForbiddenError('permission_denied')),
      })
      .catch(() => undefined);
    expect(client.getQueryData(queryKeys.auth.session())).not.toBeNull();
  });

  it('ends the session when a mutation fails with account_inactive', async () => {
    const client = createQueryClient();
    client.setQueryData(queryKeys.auth.session(), { user: { id: 'u' } });
    await client
      .getMutationCache()
      .build(client, { mutationFn: () => Promise.reject(new ForbiddenError('account_inactive')) })
      .execute(undefined)
      .catch(() => undefined);
    expect(client.getQueryData(queryKeys.auth.session())).toBeNull();
    clearSessionEnded();
  });
});
