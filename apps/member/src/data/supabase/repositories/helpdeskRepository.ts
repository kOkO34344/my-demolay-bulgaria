import { NotImplementedError } from '@/data/errors';
import type { HelpdeskRepository } from '@/data/repositories';

import type { SupabaseDeps } from '../rpc';

/**
 * Supabase implementation of `HelpdeskRepository`. Every method rejects with `NotImplementedError`
 * until the item that owns this domain replaces its stub (docs/milestones/M4a.md); `withTypedErrors`
 * turns the rejection into an `AppError`.
 */
export function createSupabaseHelpdeskRepository(_deps: SupabaseDeps): HelpdeskRepository {
  return {
    list: () => Promise.reject(new NotImplementedError('helpdesk.list')),
    get: () => Promise.reject(new NotImplementedError('helpdesk.get')),
    create: () => Promise.reject(new NotImplementedError('helpdesk.create')),
    reply: () => Promise.reject(new NotImplementedError('helpdesk.reply')),
    close: () => Promise.reject(new NotImplementedError('helpdesk.close')),
    reopen: () => Promise.reject(new NotImplementedError('helpdesk.reopen')),
    queueCounts: () => Promise.reject(new NotImplementedError('helpdesk.queueCounts')),
  };
}
