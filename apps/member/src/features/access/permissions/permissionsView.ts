import { PERMISSION_CATALOGUE, PERMISSION_GROUPS, permissionsByGroup } from '@/auth/permissions';
import { MEMBER_TYPE_GRANTS } from '@/auth/memberTypes';
import { ROLE_DEFINITIONS } from '@/auth/roles';
import type {
  MemberType,
  Permission,
  PermissionGrant,
  Role,
  RoleDefinition,
  ScopeLevel,
} from '@/domain';
import type { PermissionGroup, PermissionMeta } from '@/auth/permissions';

/**
 * Pure view model of the permission catalogue and the role matrix. Everything is derived from the
 * tables the policy uses (ROLE_DEFINITIONS, MEMBER_TYPE_GRANTS, PERMISSION_CATALOGUE); nothing here
 * is a copy of a grant.
 */

/** One cell of the matrix: the scope level a role (or member type) holds a permission at. */
export interface MatrixCell {
  scope: ScopeLevel;
  /** National grant that does not reach into chapters. */
  nationalOnly: boolean;
  /** Self grant that also covers the records of linked children. */
  linked: boolean;
}

/**
 * Member types as shown in the matrix. `active` and `advisor` share the same base grants (a test
 * pins that), so they are one column; `senior` differs by `event.add` (M2i: seniors add events only
 * through an office), and `parent` is the last.
 */
export const MEMBER_COLUMNS = [
  { key: 'members', memberTypes: ['active'] },
  // Advisors hold the active grants plus chapter.setup.answer (M2e), so they have their own column.
  { key: 'advisor', memberTypes: ['advisor'] },
  { key: 'senior', memberTypes: ['senior'] },
  { key: 'parent', memberTypes: ['parent'] },
] as const satisfies ReadonlyArray<{ key: string; memberTypes: readonly MemberType[] }>;
export type MemberColumnKey = (typeof MEMBER_COLUMNS)[number]['key'];

function toCell(grant: PermissionGrant | undefined): MatrixCell | null {
  if (!grant) return null;
  return {
    scope: grant.scope,
    nationalOnly: grant.nationalOnly === true,
    linked: grant.linked === true,
  };
}

function findGrant(grants: readonly PermissionGrant[], permission: Permission) {
  return grants.find((g) => g.permission === permission);
}

/** Roles ordered by rank, most powerful first (the order of the matrix columns). */
export function rolesByRankDescending(
  roleDefinitions: readonly RoleDefinition[],
): RoleDefinition[] {
  return [...roleDefinitions].sort((a, b) => b.rank - a.rank);
}

/** Permission by role to the grant's scope level; `null` where the role does not hold it. */
export function matrixCells(
  roleDefinitions: readonly RoleDefinition[],
): Record<Permission, Partial<Record<Role, MatrixCell | null>>> {
  const result = {} as Record<Permission, Partial<Record<Role, MatrixCell | null>>>;
  for (const permission of Object.keys(PERMISSION_CATALOGUE) as Permission[]) {
    const row: Partial<Record<Role, MatrixCell | null>> = {};
    for (const definition of roleDefinitions) {
      row[definition.role] = toCell(findGrant(definition.grants, permission));
    }
    result[permission] = row;
  }
  return result;
}

/** The member-type cell of a permission for one matrix column. */
export function memberColumnCell(
  column: MemberColumnKey,
  permission: Permission,
): MatrixCell | null {
  const spec = MEMBER_COLUMNS.find((c) => c.key === column);
  const type = spec?.memberTypes[0];
  return type ? toCell(findGrant(MEMBER_TYPE_GRANTS[type], permission)) : null;
}

export interface RoleHolder {
  role: Role;
  rank: number;
  cell: MatrixCell;
}
export interface MemberTypeHolder {
  column: MemberColumnKey;
  memberTypes: readonly MemberType[];
  cell: MatrixCell;
}

/** Roles (most powerful first) and member-type columns that hold a permission, with their scope. */
export function holdersOf(permission: Permission): {
  roles: RoleHolder[];
  memberTypes: MemberTypeHolder[];
} {
  const roles = Object.values(ROLE_DEFINITIONS)
    .flatMap((definition): RoleHolder[] => {
      const cell = toCell(findGrant(definition.grants, permission));
      return cell ? [{ role: definition.role, rank: definition.rank, cell }] : [];
    })
    .sort((a, b) => b.rank - a.rank);
  const memberTypes = MEMBER_COLUMNS.flatMap((column): MemberTypeHolder[] => {
    const cell = memberColumnCell(column.key, permission);
    return cell ? [{ column: column.key, memberTypes: column.memberTypes, cell }] : [];
  });
  return { roles, memberTypes };
}

/** All permissions grouped for display, in catalogue order; empty groups are kept out. */
export function groupedPermissions(
  filter?: (meta: PermissionMeta) => boolean,
): Array<{ group: PermissionGroup; permissions: PermissionMeta[] }> {
  return permissionsByGroup()
    .map(({ group, permissions }) => ({
      group,
      permissions: filter ? permissions.filter(filter) : permissions,
    }))
    .filter((entry) => entry.permissions.length > 0);
}

/** A role's grants grouped by permission group, with the catalogue's metadata. */
export function roleGrantsByGroup(
  definition: RoleDefinition,
): Array<{ group: PermissionGroup; grants: Array<{ meta: PermissionMeta; cell: MatrixCell }> }> {
  return groupedPermissions()
    .map(({ group, permissions }) => ({
      group,
      grants: permissions.flatMap((meta) => {
        const cell = toCell(findGrant(definition.grants, meta.permission));
        return cell ? [{ meta, cell }] : [];
      }),
    }))
    .filter((entry) => entry.grants.length > 0);
}

/** i18n key of the short scope abbreviation (S, C, M, N, Sys), language-specific. */
export function scopeAbbreviation(level: ScopeLevel): string {
  return `accessPermissions.scopeAbbreviation.${level}`;
}

export function isPermissionGroup(value: string): value is PermissionGroup {
  return (PERMISSION_GROUPS as readonly string[]).includes(value);
}
