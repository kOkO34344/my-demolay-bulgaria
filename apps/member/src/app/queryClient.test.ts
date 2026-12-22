import { afterEach, describe, expect, it, vi } from 'vitest';

import { ForbiddenError, UnauthorizedError } from '@/data/errors';
import { queryKeys } from '@/data/hooks/queryKeys';
import { repositories } from '@/data/registry';

import { createQueryClient } from './queryClient';

afterEach(() => vi.restoreAllMocks());

function setup(signedIn: boolean) {
  const logout = vi.spyOn(repositories.auth, 'logout').mockResolvedValue(undefined);
  const client = createQueryClient();
  client.setQueryData(queryKeys.auth.session(), signedIn ? { user: 'somebody' } : null);
  const fail = (error: Error) =>
    client
      .fetchQuery({ queryKey: ['probe'], queryFn: () => Promise.reject(error) })
      .catch(() => undefined);
  return { client, logout, fail };
}

describe('a query the server refuses because the session is gone', () => {
  it.each([
    ['a locked account', new ForbiddenError('account_inactive')],
    ['an expired session', new UnauthorizedError('session_expired')],
  ])('ends the session and removes its tokens: %s', async (_name, error) => {
    const { client, logout, fail } = setup(true);
    await fail(error);
    expect(client.getQueryData(queryKeys.auth.session())).toBeNull();
    expect(logout).toHaveBeenCalledTimes(1);
  });

  it('survives a sign-out that fails', async () => {
    const { client, logout, fail } = setup(true);
    logout.mockRejectedValue(new Error('offline'));
    await fail(new ForbiddenError('account_inactive'));
    expect(client.getQueryData(queryKeys.auth.session())).toBeNull();
  });

  it('does nothing when nobody is signed in, or for another refusal', async () => {
    const out = setup(false);
    await out.fail(new UnauthorizedError('session_expired'));
    expect(out.logout).not.toHaveBeenCalled();
    const { client, logout, fail } = setup(true);
    await fail(new ForbiddenError('permission_denied'));
    expect(client.getQueryData(queryKeys.auth.session())).not.toBeNull();
    expect(logout).not.toHaveBeenCalled();
  });
});
