import { toAppError } from '@/data/errors';
import type { Repositories } from '@/data/repositories';
import { env, type DataSource } from '@/lib/env';

/**
 * Picks the repository implementation once at startup:
 *   VITE_DATA_SOURCE=mock (default) → session-scoped mock repositories (the demo backend)
 *   VITE_DATA_SOURCE=supabase       → the Supabase adapter (src/data/supabase)
 * Every method is wrapped so ANY rejection is a typed AppError (unexpected bugs become UnknownError).
 * Only the hooks in src/data/hooks use this; UI code never imports it.
 */

type AnyFn = (...args: never[]) => Promise<unknown>;

function wrapRepository<R extends object>(repository: R): R {
  const wrapped: Record<string, unknown> = {};
  for (const [name, member] of Object.entries(repository)) {
    if (typeof member !== 'function') {
      wrapped[name] = member;
      continue;
    }
    const method = member as AnyFn;
    wrapped[name] = async (...args: never[]) => {
      try {
        return await method.apply(repository, args);
      } catch (error) {
        throw toAppError(error);
      }
    };
  }
  return wrapped as R;
}

/** Wraps every repository method so rejections are always AppError instances. */
export function withTypedErrors(repositories: Repositories): Repositories {
  const result = {} as Record<keyof Repositories, unknown>;
  for (const key of Object.keys(repositories) as Array<keyof Repositories>) {
    result[key] = wrapRepository(repositories[key]);
  }
  return result as Repositories;
}

export async function createRepositories(
  source: DataSource = env.dataSource,
): Promise<Repositories> {
  if (source === 'supabase') {
    // The adapter (and supabase-js) load only for supabase builds and tests.
    const { createSupabaseRepositories } = await import('@/data/supabase');
    return withTypedErrors(createSupabaseRepositories());
  }
  // Mock code is only reachable through this import. Builds with VITE_DATA_SOURCE=supabase replace
  // the literal below, so the bundler drops the branch together with the mock repositories and seed.
  if (import.meta.env.VITE_DATA_SOURCE === 'supabase') {
    throw new Error('Mock repositories are not part of this build');
  }
  const { createMockRepositories } = await import('@/data/mock');
  return withTypedErrors(createMockRepositories());
}

export const repositories: Repositories = await createRepositories();
