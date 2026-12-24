import { describe, expect, it } from 'vitest';

import {
  MEMBER_TYPE_GRANTS,
  PERMISSION_GROUPS,
  PERMISSIONS,
  ROLES,
  ROLE_DEFINITIONS,
  effectivePermissions,
  listRoleDefinitions,
  resolveGrantScope,
} from '@/auth';
import { COLUMNS, MATRIX } from '@/auth/matrix';
import { roleSubject } from '@/test';

import {
  groupedPermissions,
  holdersOf,
  matrixCells,
  memberColumnCell,
  roleGrantsByGroup,
  rolesByRankDescending,
  scopeAbbreviation,
} from './permissionsView';

const definitions = listRoleDefinitions();

describe('matrixCells', () => {
  it('covers every permission and every role', () => {
    const cells = matrixCells(definitions);
    expect(Object.keys(cells)).toHaveLength(PERMISSIONS.length);
    for (const permission of PERMISSIONS) {
      expect(Object.keys(cells[permission])).toHaveLength(ROLES.length);
    }
  });

  it.each(ROLES)('agrees with effectivePermissions for a subject holding only %s', (role) => {
    const cells = matrixCells(definitions);
    const subject = roleSubject(role);
    const fromRole = effectivePermissions(subject).filter((g) => g.source === 'role');
    const held = PERMISSIONS.filter((p) => cells[p][role]);
    expect(new Set(fromRole.map((g) => g.permission))).toEqual(new Set(held));
    for (const grant of fromRole) {
      const cell = cells[grant.permission][role];
      expect(cell?.nationalOnly).toBe(grant.nationalOnly === true);
      expect(cell?.linked).toBe(grant.linked === true);
      expect(grant.scope.level).toBe(
        resolveGrantScope(cell!.scope, subject.roles[0]!.scope, subject.homeChapterId).level,
      );
    }
  });
});

describe('docs/ROLES-AND-PERMISSIONS.md section 4', () => {
  it('shows a cell for every Y or C of the matrix and none for a blank, per role', () => {
    const cells = matrixCells(definitions);
    const roleColumns = COLUMNS.filter((c): c is (typeof ROLES)[number] => c !== 'parent');
    for (const row of MATRIX) {
      roleColumns.forEach((role) => {
        const cell = row.cells[COLUMNS.indexOf(role)];
        const grantedFromRole = row.permissions.filter((p) => cells[p][role]);
        if (cell === 'Y' || cell === 'C') {
          // Reads and self-service rows may come from the member type instead of the role.
          const fromType = row.permissions.filter(
            (p) =>
              !cells[p][role] &&
              (memberColumnCell('members', p) !== null ||
                memberColumnCell('advisor', p) !== null),
          );
          expect(grantedFromRole.length + fromType.length, `${row.capability} / ${role}`).toBe(
            row.permissions.length,
          );
        }
        if (cell === '') {
          // A national row only needs the role to lack the permission at national level; a
          // chapter row ignores national-only grants.
          const blocking = grantedFromRole.filter((p) => {
            const held = cells[p][role]!;
            return row.target === 'national'
              ? ['national', 'system'].includes(held.scope)
              : !held.nationalOnly;
          });
          expect(blocking, `${row.capability} / ${role}`).toEqual([]);
        }
      });
    }
  });
});

describe('member columns', () => {
  it('keeps the advisor column honest: the active grants plus chapter.setup.answer (M2e)', () => {
    expect(
      MEMBER_TYPE_GRANTS.advisor.filter((g) => g.permission !== 'chapter.setup.answer'),
    ).toEqual(MEMBER_TYPE_GRANTS.active);
    expect(memberColumnCell('advisor', 'chapter.setup.answer')?.scope).toBe('chapter');
    expect(memberColumnCell('members', 'chapter.setup.answer')).toBeNull();
  });

  it('keeps the senior column honest: the active grants without event.add', () => {
    expect(MEMBER_TYPE_GRANTS.senior).toEqual(
      MEMBER_TYPE_GRANTS.active.filter((g) => g.permission !== 'event.add'),
    );
  });

  it('reads the cells from MEMBER_TYPE_GRANTS', () => {
    for (const permission of PERMISSIONS) {
      expect(memberColumnCell('members', permission)?.scope).toBe(
        MEMBER_TYPE_GRANTS.active.find((g) => g.permission === permission)?.scope,
      );
      expect(memberColumnCell('parent', permission)?.linked ?? false).toBe(
        MEMBER_TYPE_GRANTS.parent.find((g) => g.permission === permission)?.linked === true,
      );
    }
  });
});

describe('holdersOf', () => {
  it.each(PERMISSIONS)('equals the set computed from ROLE_DEFINITIONS for %s', (permission) => {
    const expectedRoles = ROLES.filter((role) =>
      ROLE_DEFINITIONS[role].grants.some((g) => g.permission === permission),
    );
    const holders = holdersOf(permission);
    expect(new Set(holders.roles.map((h) => h.role))).toEqual(new Set(expectedRoles));
    const ranks = holders.roles.map((h) => h.rank);
    expect(ranks).toEqual([...ranks].sort((a, b) => b - a));
    const expectedParent = MEMBER_TYPE_GRANTS.parent.some((g) => g.permission === permission);
    expect(holders.memberTypes.some((h) => h.column === 'parent')).toBe(expectedParent);
  });
});

describe('grouping', () => {
  it('lists every permission once, in permission groups', () => {
    const all = groupedPermissions().flatMap((g) => g.permissions.map((p) => p.permission));
    expect(all).toHaveLength(PERMISSIONS.length);
    expect(new Set(all).size).toBe(PERMISSIONS.length);
    expect(groupedPermissions().length).toBeLessThanOrEqual(PERMISSION_GROUPS.length);
  });

  it('groups one role grants completely', () => {
    for (const definition of definitions) {
      const count = roleGrantsByGroup(definition).reduce((sum, g) => sum + g.grants.length, 0);
      expect(count).toBe(definition.grants.length);
    }
  });

  it('orders roles by rank, most powerful first', () => {
    const ranks = rolesByRankDescending(definitions).map((d) => d.rank);
    expect(ranks).toEqual([...ranks].sort((a, b) => b - a));
  });

  it('names an abbreviation key per scope level', () => {
    expect(scopeAbbreviation('national')).toBe('accessPermissions.scopeAbbreviation.national');
  });
});
