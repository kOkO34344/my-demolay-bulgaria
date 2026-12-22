import { NotImplementedError } from '@/data/errors';
import type { VerificationRepository } from '@/data/repositories';

import type { SupabaseDeps } from '../rpc';

/**
 * Supabase implementation of `VerificationRepository`. Every method rejects with `NotImplementedError`
 * until the item that owns this domain replaces its stub (docs/milestones/M4a.md); `withTypedErrors`
 * turns the rejection into an `AppError`.
 */
export function createSupabaseVerificationRepository(_deps: SupabaseDeps): VerificationRepository {
  return {
    list: () => Promise.reject(new NotImplementedError('verifications.list')),
    decide: () => Promise.reject(new NotImplementedError('verifications.decide')),
  };
}
