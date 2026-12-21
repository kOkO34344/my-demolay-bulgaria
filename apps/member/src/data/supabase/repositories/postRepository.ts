import { NotImplementedError } from '@/data/errors';
import type { PostRepository } from '@/data/repositories';

import type { SupabaseDeps } from '../rpc';

/**
 * Supabase implementation of `PostRepository`. Every method rejects with `NotImplementedError`
 * until the item that owns this domain replaces its stub (docs/milestones/M4a.md); `withTypedErrors`
 * turns the rejection into an `AppError`.
 */
export function createSupabasePostRepository(_deps: SupabaseDeps): PostRepository {
  return {
    list: () => Promise.reject(new NotImplementedError('posts.list')),
    listManaged: () => Promise.reject(new NotImplementedError('posts.listManaged')),
    get: () => Promise.reject(new NotImplementedError('posts.get')),
    getRelated: () => Promise.reject(new NotImplementedError('posts.getRelated')),
    create: () => Promise.reject(new NotImplementedError('posts.create')),
    update: () => Promise.reject(new NotImplementedError('posts.update')),
    submit: () => Promise.reject(new NotImplementedError('posts.submit')),
    withdraw: () => Promise.reject(new NotImplementedError('posts.withdraw')),
    publish: () => Promise.reject(new NotImplementedError('posts.publish')),
    returnToDraft: () => Promise.reject(new NotImplementedError('posts.returnToDraft')),
    archive: () => Promise.reject(new NotImplementedError('posts.archive')),
    restore: () => Promise.reject(new NotImplementedError('posts.restore')),
    approvePublic: () => Promise.reject(new NotImplementedError('posts.approvePublic')),
    markRead: () => Promise.reject(new NotImplementedError('posts.markRead')),
  };
}
