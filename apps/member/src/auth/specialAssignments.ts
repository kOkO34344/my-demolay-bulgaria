import type { Permission } from '@/domain';

/**
 * The only permissions a special (time-boxed) assignment may grant: ten low-risk, event, post and
 * resource-authoring capabilities (exact codes, no wildcards). Everything that touches personal
 * data, roles, accounts, payments, audit, integrations or approvals stays with roles.
 * The generator emits `app.special_assignable_permissions` from this list, so SQL enforces the same
 * allowlist. Open to correction by the product owner (docs/DECISIONS.md, M3).
 */
export const SPECIAL_ASSIGNABLE_PERMISSIONS: readonly Permission[] = [
  'event.create',
  'event.update',
  'event.participants.read',
  'attendance.read',
  'attendance.manage',
  'resource.upload',
  'post.create',
  'post.update',
  'post.submit',
  'translation.create',
];

export function isSpecialAssignable(permission: Permission): boolean {
  return SPECIAL_ASSIGNABLE_PERMISSIONS.includes(permission);
}
