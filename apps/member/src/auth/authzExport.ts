import { PERMISSIONS, ROLES, type MemberType, type Permission, type Role } from '@/domain';
import { DB_LIMITS } from '@/domain/limits';

import { MEMBER_TYPE_GRANTS } from './memberTypes';
import { PERMISSION_CATALOGUE } from './permissions';
import { ROLE_DEFINITIONS } from './roles';
import { SPECIAL_ASSIGNABLE_PERMISSIONS } from './specialAssignments';

/**
 * Canonical, label-free export of the authorization source of truth (permission catalogue, role
 * definitions, member-type grants, shared limits and the special-assignment allowlist). The database
 * generator (supabase/tools/gen-db.ts) writes it to supabase/generated/authz.json and into the
 * generated reference migration; authz.parity.test.ts regenerates it in memory and compares, so SQL
 * and TypeScript cannot drift. Pure TypeScript: no React, shared with the server.
 */

export interface AuthzPermissionRow {
  code: string;
  grp: string;
  plannedPhase: number | null;
  scopeLevels: string[];
}
export interface AuthzRoleRow {
  allowedScopeLevels: string[];
  code: string;
  defaultScopeLevel: string;
  level: string;
  rank: number;
}
export interface AuthzRoleGrantRow {
  linked: boolean;
  nationalOnly: boolean;
  permission: string;
  role: string;
  scopeLevel: string;
}
export interface AuthzMemberTypeGrantRow {
  linked: boolean;
  memberType: string;
  permission: string;
  scopeLevel: string;
}

export interface AuthzReference {
  limits: Record<string, number>;
  memberTypeGrants: AuthzMemberTypeGrantRow[];
  permissions: AuthzPermissionRow[];
  roleGrants: AuthzRoleGrantRow[];
  roles: AuthzRoleRow[];
  specialAssignable: string[];
}

const byKey = <T>(rows: T[], key: (row: T) => string): T[] =>
  [...rows].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));

/** Canonical authz reference: sorted rows, labels excluded. */
export function buildAuthzReference(): AuthzReference {
  const permissions = byKey(
    PERMISSIONS.map((code): AuthzPermissionRow => {
      const meta = PERMISSION_CATALOGUE[code];
      return {
        code,
        grp: meta.group,
        plannedPhase: meta.plannedPhase ?? null,
        scopeLevels: [...meta.scopeLevels],
      };
    }),
    (r) => r.code,
  );
  const roles = byKey(
    ROLES.map((code): AuthzRoleRow => {
      const def = ROLE_DEFINITIONS[code];
      return {
        allowedScopeLevels: [...def.allowedScopeLevels],
        code,
        defaultScopeLevel: def.defaultScopeLevel,
        level: def.level,
        rank: def.rank,
      };
    }),
    (r) => r.code,
  );
  const roleGrants = byKey(
    ROLES.flatMap((role) =>
      ROLE_DEFINITIONS[role].grants.map((g): AuthzRoleGrantRow => ({
        linked: g.linked === true,
        nationalOnly: g.nationalOnly === true,
        permission: g.permission,
        role,
        scopeLevel: g.scope,
      })),
    ),
    (r) => `${r.role}|${r.permission}`,
  );
  const memberTypeGrants = byKey(
    (Object.keys(MEMBER_TYPE_GRANTS) as MemberType[]).flatMap((memberType) =>
      MEMBER_TYPE_GRANTS[memberType].map((g): AuthzMemberTypeGrantRow => ({
        linked: g.linked === true,
        memberType,
        permission: g.permission,
        scopeLevel: g.scope,
      })),
    ),
    (r) => `${r.memberType}|${r.permission}`,
  );
  return {
    limits: { ...DB_LIMITS },
    memberTypeGrants,
    permissions,
    roleGrants,
    roles,
    specialAssignable: [...SPECIAL_ASSIGNABLE_PERMISSIONS].sort(),
  };
}

/** JSON.stringify over sorted keys, two-space indent, trailing newline: byte-stable output. */
export function stableStringify(value: unknown): string {
  const sort = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sort);
    if (v && typeof v === 'object') {
      return Object.fromEntries(
        Object.entries(v as Record<string, unknown>)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([k, val]) => [k, sort(val)]),
      );
    }
    return v;
  };
  return `${JSON.stringify(sort(value), null, 2)}\n`;
}

/** Compact canonical text hashed for `grants-sha256` (the same text in the generator and the test). */
export function canonicalAuthzText(reference: AuthzReference): string {
  return stableStringify(reference);
}

export type { Permission, Role };
