import { NotImplementedError } from '@/data/errors';
import type { TranslationRepository } from '@/data/repositories';

import type { SupabaseDeps } from '../rpc';

/**
 * Supabase implementation of `TranslationRepository`. Every method rejects with `NotImplementedError`
 * until the item that owns this domain replaces its stub (docs/milestones/M4a.md); `withTypedErrors`
 * turns the rejection into an `AppError`.
 */
export function createSupabaseTranslationRepository(_deps: SupabaseDeps): TranslationRepository {
  return {
    listTasks: () => Promise.reject(new NotImplementedError('translations.listTasks')),
    updateTranslation: () =>
      Promise.reject(new NotImplementedError('translations.updateTranslation')),
    markReviewed: () => Promise.reject(new NotImplementedError('translations.markReviewed')),
  };
}
