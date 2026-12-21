import { NotImplementedError } from '@/data/errors';
import type { ResourceRepository } from '@/data/repositories';

import type { SupabaseDeps } from '../rpc';

/**
 * Supabase implementation of `ResourceRepository`. Every method rejects with `NotImplementedError`
 * until the item that owns this domain replaces its stub (docs/milestones/M4a.md); `withTypedErrors`
 * turns the rejection into an `AppError`.
 */
export function createSupabaseResourceRepository(_deps: SupabaseDeps): ResourceRepository {
  return {
    list: () => Promise.reject(new NotImplementedError('resources.list')),
    get: () => Promise.reject(new NotImplementedError('resources.get')),
    create: () => Promise.reject(new NotImplementedError('resources.create')),
    update: () => Promise.reject(new NotImplementedError('resources.update')),
    archive: () => Promise.reject(new NotImplementedError('resources.archive')),
    restore: () => Promise.reject(new NotImplementedError('resources.restore')),
    simulateDownload: () => Promise.reject(new NotImplementedError('resources.simulateDownload')),
  };
}
