import { NotImplementedError } from '@/data/errors';
import type { SignupRepository } from '@/data/repositories';

import type { SupabaseDeps } from '../rpc';

/**
 * Supabase implementation of `SignupRepository`. Every method rejects with `NotImplementedError`
 * until the item that owns this domain replaces its stub (docs/milestones/M4a.md); `withTypedErrors`
 * turns the rejection into an `AppError`.
 */
export function createSupabaseSignupRepository(_deps: SupabaseDeps): SignupRepository {
  return {
    options: () => Promise.reject(new NotImplementedError('signup.options')),
    start: () => Promise.reject(new NotImplementedError('signup.start')),
    resend: () => Promise.reject(new NotImplementedError('signup.resend')),
    verify: () => Promise.reject(new NotImplementedError('signup.verify')),
  };
}
