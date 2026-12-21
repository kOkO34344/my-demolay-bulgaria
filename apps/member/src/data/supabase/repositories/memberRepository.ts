import { NotImplementedError } from '@/data/errors';
import type { MemberRepository } from '@/data/repositories';

import type { SupabaseDeps } from '../rpc';
import { loadCurrentMember } from '../session';

/**
 * Supabase implementation of `MemberRepository`. M4a.3 wrote `getMe` (the shell reads it on every
 * page); every other method rejects with `NotImplementedError` until M4a.4 replaces its stub.
 */
export function createSupabaseMemberRepository(deps: SupabaseDeps): MemberRepository {
  return {
    getMe: () => loadCurrentMember(deps),
    updateOwnProfile: () => Promise.reject(new NotImplementedError('members.updateOwnProfile')),
    requestPhoneChange: () => Promise.reject(new NotImplementedError('members.requestPhoneChange')),
    confirmPhoneChange: () => Promise.reject(new NotImplementedError('members.confirmPhoneChange')),
    list: () => Promise.reject(new NotImplementedError('members.list')),
    get: () => Promise.reject(new NotImplementedError('members.get')),
    directory: () => Promise.reject(new NotImplementedError('members.directory')),
    setStatus: () => Promise.reject(new NotImplementedError('members.setStatus')),
    sendMessage: () => Promise.reject(new NotImplementedError('members.sendMessage')),
    listMyMessages: () => Promise.reject(new NotImplementedError('members.listMyMessages')),
    markMessageRead: () => Promise.reject(new NotImplementedError('members.markMessageRead')),
  };
}
