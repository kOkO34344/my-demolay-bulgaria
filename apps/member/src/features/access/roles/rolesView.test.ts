import { describe, expect, it } from 'vitest';

import { SPECIAL_ASSIGNABLE_PERMISSIONS } from '@/auth/specialAssignments';
import type { RoleAssignmentView, SpecialAssignmentView } from '@/domain';

import {
  clampDuration,
  durationPresets,
  explainDenial,
  filterAssignments,
  filterSpecial,
  parseRolesQuery,
  permissionOptionsForSpecial,
  scopeAfterRoleChange,
  scopeOptionsForPermission,
  scopeOptionsForRole,
} from './rolesView';

describe('parseRolesQuery', () => {
  it('defaults to the assignments tab with no filters', () => {
    expect(parseRolesQuery(new URLSearchParams())).toEqual({
      tab: 'assignments',
      q: '',
      role: 'all',
      chapter: 'all',
      state: 'all',
      ended: false,
      user: null,
      dialog: null,
    });
  });

  it('reads the known values and ignores unknown ones', () => {
    const query = parseRolesQuery(
      new URLSearchParams(
        'tab=special&q=ana&role=ch_sec&chapter=ch-1&state=active&ended=1&user=u-s05&dialog=special',
      ),
    );
    expect(query).toMatchObject({
      tab: 'special',
      q: 'ana',
      role: 'ch_sec',
      chapter: 'ch-1',
      state: 'active',
      ended: true,
      user: 'u-s05',
      dialog: 'special',
    });
    expect(
      parseRolesQuery(new URLSearchParams('tab=x&role=king&state=gone&dialog=delete')),
    ).toMatchObject({ tab: 'assignments', role: 'all', state: 'all', dialog: null });
  });
});

describe('explainDenial', () => {
  it('maps every denial reason to a key', () => {
    for (const reason of [
      'missing_permission',
      'self_assignment',
      'scope_not_allowed_for_role',
      'scope_not_covered',
      'escalation',
      'target_outranks',
    ] as const) {
      expect(explainDenial(reason)).toBe(`accessRoles.denial.${reason}`);
    }
    expect(explainDenial(undefined)).toBe('accessRoles.denial.missing_permission');
  });
});

describe('durations', () => {
  it('offers 7, 30, 90 and 180 days and clamps to the 180-day cap', () => {
    expect([...durationPresets]).toEqual([7, 30, 90, 180]);
    expect(clampDuration(181)).toBe(180);
    expect(clampDuration(0)).toBe(1);
    expect(clampDuration(-5)).toBe(1);
    expect(clampDuration(12.7)).toBe(12);
    expect(clampDuration(Number.NaN)).toBe(1);
  });
});

describe('scope options', () => {
  it('lists the levels a role allows, without self', () => {
    expect(scopeOptionsForRole('ch_treas')).toEqual(['chapter']);
    expect(scopeOptionsForRole('nat_coord')).toEqual(['national']);
    expect(scopeOptionsForRole('sysadmin')).toEqual(['system']);
    expect(scopeOptionsForRole('ch_chairman')).toEqual(['chapter']);
  });

  it('keeps the current level when it still fits, else the role default', () => {
    expect(scopeAfterRoleChange('ch_treas', 'national')).toBe('chapter');
    expect(scopeAfterRoleChange('nat_coord', null)).toBe('national');
  });

  it('lists the levels of a special permission', () => {
    const levels = scopeOptionsForPermission('event.create');
    expect(levels).toContain('chapter');
    expect(levels).not.toContain('self');
  });
});

describe('permissionOptionsForSpecial', () => {
  it('groups exactly the ten allowlisted permissions', () => {
    const groups = permissionOptionsForSpecial();
    const flat = groups.flatMap((g) => g.permissions).sort();
    expect(flat).toEqual([...SPECIAL_ASSIGNABLE_PERMISSIONS].sort());
    expect(flat).toHaveLength(10);
    expect(groups.map((g) => g.group)).toContain('events');
  });
});

describe('filters', () => {
  const person = (id: string, en: string, bg: string) => ({
    id,
    displayName: { en, bg },
    avatarUrl: null,
  });
  const row = (
    id: string,
    role: RoleAssignmentView['role'],
    chapter: string,
    en: string,
    bg: string,
  ) =>
    ({
      id,
      role,
      memberChapterId: chapter,
      member: person(id, en, bg),
    }) as unknown as RoleAssignmentView;

  it('filters role rows by name in either language, role and chapter', () => {
    const rows = [
      row('a', 'ch_sec', 'ch-1', 'Ivan Petrov', 'Иван Петров'),
      row('b', 'ch_treas', 'ch-2', 'Maria Ivanova', 'Мария Иванова'),
    ];
    const all = { q: '', role: 'all', chapter: 'all' } as const;
    expect(filterAssignments(rows, all)).toHaveLength(2);
    expect(filterAssignments(rows, { ...all, q: 'ivan' })).toHaveLength(2);
    expect(filterAssignments(rows, { ...all, q: 'петров' })).toHaveLength(1);
    expect(filterAssignments(rows, { ...all, role: 'ch_treas' }).map((r) => r.id)).toEqual(['b']);
    expect(filterAssignments(rows, { ...all, chapter: 'ch-1' }).map((r) => r.id)).toEqual(['a']);
  });

  it('filters special rows by name, chapter and state', () => {
    const rows = [
      { id: 's1', state: 'active', memberChapterId: 'ch-1', member: person('x', 'Ana', 'Ана') },
      {
        id: 's2',
        state: 'revoked',
        memberChapterId: 'ch-2',
        member: person('y', 'Boris', 'Борис'),
      },
    ] as unknown as SpecialAssignmentView[];
    const all = { q: '', chapter: 'all', state: 'all' } as const;
    expect(filterSpecial(rows, { ...all, state: 'revoked' }).map((r) => r.id)).toEqual(['s2']);
    expect(filterSpecial(rows, { ...all, q: 'ана' }).map((r) => r.id)).toEqual(['s1']);
    expect(filterSpecial(rows, { ...all, chapter: 'ch-2' }).map((r) => r.id)).toEqual(['s2']);
  });
});
