import { NotImplementedError } from '@/data/errors';
import type { SyncRepository } from '@/data/repositories';

import type { SupabaseDeps } from '../rpc';

/**
 * Supabase implementation of `SyncRepository`. Every method rejects with `NotImplementedError`
 * until the item that owns this domain replaces its stub (docs/milestones/M4a.md); `withTypedErrors`
 * turns the rejection into an `AppError`.
 */
export function createSupabaseSyncRepository(_deps: SupabaseDeps): SyncRepository {
  return {
    getStatus: () => Promise.reject(new NotImplementedError('sync.getStatus')),
    listJobs: () => Promise.reject(new NotImplementedError('sync.listJobs')),
    getJob: () => Promise.reject(new NotImplementedError('sync.getJob')),
    createImport: () => Promise.reject(new NotImplementedError('sync.createImport')),
    stageRows: () => Promise.reject(new NotImplementedError('sync.stageRows')),
    validateImport: () => Promise.reject(new NotImplementedError('sync.validateImport')),
    applyImport: () => Promise.reject(new NotImplementedError('sync.applyImport')),
    discardImport: () => Promise.reject(new NotImplementedError('sync.discardImport')),
    listExceptions: () => Promise.reject(new NotImplementedError('sync.listExceptions')),
    resolveException: () => Promise.reject(new NotImplementedError('sync.resolveException')),
    ignoreException: () => Promise.reject(new NotImplementedError('sync.ignoreException')),
  };
}
