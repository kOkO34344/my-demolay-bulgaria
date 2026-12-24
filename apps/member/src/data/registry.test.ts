import { afterEach, describe, expect, it, vi } from 'vitest';

import { createRepositories, withTypedErrors } from './registry';

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetModules();
});

describe('createRepositories', () => {
  it('returns the mock repositories for the mock source', async () => {
    const repositories = await createRepositories('mock');
    const session = await repositories.auth.getSession();
    expect(session === null || typeof session === 'object').toBe(true);
    expect(Object.keys(repositories)).toHaveLength(21);
  });

  it('builds the Supabase adapter for the supabase source and wraps its errors', async () => {
    vi.resetModules();
    const { NotImplementedError } = await import('@/data/errors');
    const sentinel = { fake: true };
    vi.doMock('@/data/supabase', () => ({
      createSupabaseRepositories: () => ({
        ...Object.fromEntries(
          [
            'auth',
            'members',
            'chapters',
            'posts',
            'events',
            'resources',
            'notifications',
            'audit',
            'roles',
            'sync',
            'translations',
            'signup',
            'verifications',
            'invitations',
            'onboarding',
            'chapterQuestionnaire',
            'helpdesk',
          ].map((key) => [key, {}]),
        ),
        auth: {
          getSession: () => Promise.resolve(sentinel),
          login: () => Promise.reject(new NotImplementedError('auth.login')),
          boom: () => Promise.reject(new Error('plain bug')),
        },
      }),
    }));
    const { createRepositories: create } = await import('./registry');
    const repositories = await create('supabase');
    await expect(repositories.auth.getSession()).resolves.toBe(sentinel);
    // Modules were reset, so compare by shape rather than by class identity.
    await expect(
      repositories.auth.login({ username: 'a', password: 'b', remember: true }),
    ).rejects.toMatchObject({ code: 'not_implemented' });
    const boom = (repositories.auth as unknown as { boom: () => Promise<never> }).boom();
    await expect(boom).rejects.toMatchObject({ code: 'unknown', status: 500 });
    vi.doUnmock('@/data/supabase');
  });
});

describe('withTypedErrors', () => {
  it('calls the method synchronously so an ambient request id is still set', async () => {
    const { currentRequestId, idempotent } = await import('./requestId');
    let seen: string | null = null;
    const wrapped = withTypedErrors({
      notifications: {
        markAllRead: () => {
          seen = currentRequestId();
          return Promise.resolve();
        },
      },
    } as never);
    await idempotent(() => wrapped.notifications.markAllRead());
    expect(seen).toMatch(/^[0-9a-f-]{36}$/);
  });
});
