import { NotImplementedError } from '@/data/errors';
import type { InvitationRepository } from '@/data/repositories';

import type { SupabaseDeps } from '../rpc';

/**
 * Supabase implementation of `InvitationRepository`. Every method rejects with `NotImplementedError`
 * until the item that owns this domain replaces its stub (docs/milestones/M4a.md); `withTypedErrors`
 * turns the rejection into an `AppError`.
 */
export function createSupabaseInvitationRepository(_deps: SupabaseDeps): InvitationRepository {
  return {
    list: () => Promise.reject(new NotImplementedError('invitations.list')),
    create: () => Promise.reject(new NotImplementedError('invitations.create')),
    revoke: () => Promise.reject(new NotImplementedError('invitations.revoke')),
    preview: () => Promise.reject(new NotImplementedError('invitations.preview')),
  };
}
