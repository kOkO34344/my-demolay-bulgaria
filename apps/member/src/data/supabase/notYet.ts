import { NotImplementedError } from '@/data/errors';

/**
 * The answer of a method whose Supabase adapter is not written yet (the M2d registry: M2d.9 replaces
 * every caller). Rejects with a typed `NotImplementedError`; it lives outside the `*Repository.ts`
 * files so that the implementation sweep (`notImplemented.test.ts`) can tell a left-over stub from
 * a method that is waiting for its RPC.
 */
export function notYet(operation: string): Promise<never> {
  return Promise.reject(new NotImplementedError(operation));
}
