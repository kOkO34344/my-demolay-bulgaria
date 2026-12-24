import { PERMISSION_CATALOGUE, PERMISSION_GROUPS, type PermissionGroup } from '@/auth/permissions';
import { ROLE_DEFINITIONS } from '@/auth/roles';
import { SPECIAL_ASSIGNABLE_PERMISSIONS } from '@/auth/specialAssignments';
import type { AssignRoleDenial } from '@/auth/policy';
import {
  ROLES,
  SPECIAL_ASSIGNMENT_STATES,
  type ID,
  type Permission,
  type Role,
  type RoleAssignmentView,
  type ScopeLevel,
  type SpecialAssignmentState,
  type SpecialAssignmentView,
} from '@/domain';
import { DB_LIMITS } from '@/domain/limits';

/** The two tabs of the Roles screen. */
export type RolesTab = 'assignments' | 'special';
export type RolesDialog = 'assign' | 'special';

export interface RolesQuery {
  tab: RolesTab;
  q: string;
  role: Role | 'all';
  /** A chapter id, or 'all'. */
  chapter: string;
  state: SpecialAssignmentState | 'all';
  /** "Show ended roles" (assignments) or "Show expired and revoked" (special). */
  ended: boolean;
  /** Only the roles of this user. */
  user: ID | null;
  dialog: RolesDialog | null;
}

/** Reads the screen's query string; unknown values fall back to the defaults. */
export function parseRolesQuery(params: URLSearchParams): RolesQuery {
  const tab = params.get('tab') === 'special' ? 'special' : 'assignments';
  const roleParam = params.get('role');
  const stateParam = params.get('state');
  const dialogParam = params.get('dialog');
  return {
    tab,
    q: params.get('q') ?? '',
    role: ROLES.find((r) => r === roleParam) ?? 'all',
    chapter: params.get('chapter') || 'all',
    state: SPECIAL_ASSIGNMENT_STATES.find((s) => s === stateParam) ?? 'all',
    ended: params.get('ended') === '1',
    user: params.get('user') || null,
    dialog: dialogParam === 'assign' || dialogParam === 'special' ? dialogParam : null,
  };
}

/** The i18n key that explains why `checkAssignRole` refused. */
export function explainDenial(reason: AssignRoleDenial | undefined): string {
  return `accessRoles.denial.${reason ?? 'missing_permission'}`;
}

/** Ready-made durations of a special assignment, in days. */
export const durationPresets = [7, 30, 90, 180] as const;

/** Keeps a number of days within 1 and the 180-day cap; garbage becomes 1. */
export function clampDuration(days: number): number {
  if (!Number.isFinite(days)) return 1;
  return Math.min(DB_LIMITS.SPECIAL_MAX_DAYS, Math.max(1, Math.trunc(days)));
}

const SCOPE_ORDER: ScopeLevel[] = ['chapter', 'multi_chapter', 'national', 'system'];

/** The scope levels a role may be assigned at, narrowest first, without `self`. */
export function scopeOptionsForRole(role: Role): ScopeLevel[] {
  const allowed = ROLE_DEFINITIONS[role].allowedScopeLevels;
  return SCOPE_ORDER.filter((level) => allowed.includes(level));
}

/** The level to preselect when the role changes: the current one when it still fits. */
export function scopeAfterRoleChange(role: Role, current: ScopeLevel | null): ScopeLevel {
  const options = scopeOptionsForRole(role);
  if (current && options.includes(current)) return current;
  const preferred = ROLE_DEFINITIONS[role].defaultScopeLevel;
  return options.includes(preferred) ? preferred : (options[0] ?? 'chapter');
}

/** The scope levels a special permission may be granted at, narrowest first, without `self`. */
export function scopeOptionsForPermission(permission: Permission): ScopeLevel[] {
  const allowed = PERMISSION_CATALOGUE[permission].scopeLevels;
  return SCOPE_ORDER.filter((level) => allowed.includes(level));
}

export interface PermissionOptionGroup {
  group: PermissionGroup;
  permissions: Permission[];
}

/** The ten allowlisted permissions, grouped by the catalogue's permission group. */
export function permissionOptionsForSpecial(): PermissionOptionGroup[] {
  return PERMISSION_GROUPS.map((group) => ({
    group,
    permissions: SPECIAL_ASSIGNABLE_PERMISSIONS.filter(
      (permission) => PERMISSION_CATALOGUE[permission].group === group,
    ),
  })).filter((entry) => entry.permissions.length > 0);
}

/** True when the row is a role that comes from a position mapping (it cannot be ended by hand). */
export function isMappedRole(row: Pick<RoleAssignmentView, 'source'>): boolean {
  return row.source === 'mapping';
}

/** True when the row is projected from an office term (M2e): it ends only through the office. */
export function isOfficeRole(row: Pick<RoleAssignmentView, 'source'>): boolean {
  return row.source === 'office';
}

function matches(text: string, needle: string): boolean {
  return text.toLocaleLowerCase().includes(needle.trim().toLocaleLowerCase());
}

/** Client-side filters over the loaded role rows: member name, role and chapter. */
export function filterAssignments(
  rows: RoleAssignmentView[],
  query: Pick<RolesQuery, 'q' | 'role' | 'chapter'>,
): RoleAssignmentView[] {
  return rows.filter((row) => {
    if (query.q.trim() !== '') {
      const names = `${row.member.displayName.en} ${row.member.displayName.bg}`;
      if (!matches(names, query.q)) return false;
    }
    if (query.role !== 'all' && row.role !== query.role) return false;
    if (query.chapter !== 'all' && row.memberChapterId !== query.chapter) return false;
    return true;
  });
}

/** Client-side filters over the loaded special assignments: member name, chapter and state. */
export function filterSpecial(
  rows: SpecialAssignmentView[],
  query: Pick<RolesQuery, 'q' | 'chapter' | 'state'>,
): SpecialAssignmentView[] {
  return rows.filter((row) => {
    if (query.q.trim() !== '') {
      const names = `${row.member.displayName.en} ${row.member.displayName.bg}`;
      if (!matches(names, query.q)) return false;
    }
    if (query.chapter !== 'all' && row.memberChapterId !== query.chapter) return false;
    if (query.state !== 'all' && row.state !== query.state) return false;
    return true;
  });
}
