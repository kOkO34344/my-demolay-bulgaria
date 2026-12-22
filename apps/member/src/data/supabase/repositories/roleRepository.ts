import { NotImplementedError } from '@/data/errors';
import type { RoleRepository } from '@/data/repositories';

import type { SupabaseDeps } from '../rpc';

/**
 * Supabase implementation of `RoleRepository`. Every method rejects with `NotImplementedError`
 * until the item that owns this domain replaces its stub (docs/milestones/M4a.md); `withTypedErrors`
 * turns the rejection into an `AppError`.
 */
export function createSupabaseRoleRepository(_deps: SupabaseDeps): RoleRepository {
  return {
    listRoleDefinitions: () => Promise.reject(new NotImplementedError('roles.listRoleDefinitions')),
    listAssignments: () => Promise.reject(new NotImplementedError('roles.listAssignments')),
    assignRole: () => Promise.reject(new NotImplementedError('roles.assignRole')),
    removeRole: () => Promise.reject(new NotImplementedError('roles.removeRole')),
    listSpecialAssignments: () =>
      Promise.reject(new NotImplementedError('roles.listSpecialAssignments')),
    createSpecialAssignment: () =>
      Promise.reject(new NotImplementedError('roles.createSpecialAssignment')),
    revokeSpecialAssignment: () =>
      Promise.reject(new NotImplementedError('roles.revokeSpecialAssignment')),
    listMappings: () => Promise.reject(new NotImplementedError('roles.listMappings')),
    createMapping: () => Promise.reject(new NotImplementedError('roles.createMapping')),
    updateMapping: () => Promise.reject(new NotImplementedError('roles.updateMapping')),
    deleteMapping: () => Promise.reject(new NotImplementedError('roles.deleteMapping')),
    previewMapping: () => Promise.reject(new NotImplementedError('roles.previewMapping')),
    listImportedPositions: () =>
      Promise.reject(new NotImplementedError('roles.listImportedPositions')),
    reapplyMappings: () => Promise.reject(new NotImplementedError('roles.reapplyMappings')),
  };
}
