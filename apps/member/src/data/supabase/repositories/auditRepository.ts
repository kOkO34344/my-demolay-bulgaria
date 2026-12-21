import { NotImplementedError } from '@/data/errors';
import type { AuditRepository } from '@/data/repositories';

import type { SupabaseDeps } from '../rpc';

/**
 * Supabase implementation of `AuditRepository`. Every method rejects with `NotImplementedError`
 * until the item that owns this domain replaces its stub (docs/milestones/M4a.md); `withTypedErrors`
 * turns the rejection into an `AppError`.
 */
export function createSupabaseAuditRepository(_deps: SupabaseDeps): AuditRepository {
  return {
    list: () => Promise.reject(new NotImplementedError('audit.list')),
    forEntity: () => Promise.reject(new NotImplementedError('audit.forEntity')),
    forMember: () => Promise.reject(new NotImplementedError('audit.forMember')),
    exportEntries: () => Promise.reject(new NotImplementedError('audit.exportEntries')),
  };
}
