import { describe, expect, it } from 'vitest';

import type { PositionRoleMapping } from '@/domain';

import {
  emptyMappingForm,
  filterMappings,
  isMappableRole,
  mappingToForm,
  parseMappingsQuery,
  scopeLevelAfterRoleChange,
  scopeLevelsForRole,
  toMappingInput,
} from './mappingForm';

const mapping = (over: Partial<PositionRoleMapping>): PositionRoleMapping => ({
  id: 'm',
  positionCode: 'CH_SECRETARY',
  positionTitle: { en: 'Chapter Secretary', bg: 'Секретар' },
  role: 'ch_sec',
  scopeLevel: 'chapter',
  priority: 100,
  active: true,
  notes: '',
  updatedAt: '2026-01-01T00:00:00.000Z',
  updatedBy: null,
  ...over,
});

describe('scopeLevelsForRole', () => {
  it('offers the four non-self levels without a role', () => {
    expect(scopeLevelsForRole(null)).toEqual(['chapter', 'multi_chapter', 'national', 'system']);
  });

  it('follows the role definition and never offers self', () => {
    expect(scopeLevelsForRole('advisor')).toEqual(['national']);
    expect(scopeLevelsForRole('ch_sec')).toEqual(['chapter']);
    for (const level of scopeLevelsForRole('ch_chairman')) expect(level).not.toBe('self');
  });
});

describe('isMappableRole', () => {
  it('excludes only the system administrator', () => {
    expect(isMappableRole('sysadmin')).toBe(false);
    expect(isMappableRole('nat_coord')).toBe(true);
  });
});

describe('scopeLevelAfterRoleChange', () => {
  it('keeps a level the role allows and moves otherwise', () => {
    expect(scopeLevelAfterRoleChange(null, 'national')).toBe('national');
    expect(scopeLevelAfterRoleChange('nat_coord', 'chapter')).toBe('national');
    expect(scopeLevelAfterRoleChange('ch_sec', 'chapter')).toBe('chapter');
  });
});

describe('form mapping', () => {
  it('starts with a null role, chapter level and priority 100, pre-filled from a position', () => {
    const form = emptyMappingForm({ code: 'nat_inspector', title: { en: 'A', bg: 'Б' } });
    expect(form).toMatchObject({
      positionCode: 'NAT_INSPECTOR',
      role: 'none',
      scopeLevel: 'chapter',
    });
    expect(toMappingInput(form)).toMatchObject({ role: null, priority: 100 });
  });

  it('round-trips a mapping and trims the text', () => {
    const form = mappingToForm(mapping({ notes: ' x ' }));
    expect(toMappingInput({ ...form, notes: ' x ' })).toMatchObject({ role: 'ch_sec', notes: 'x' });
  });

  it('keeps an empty priority invalid', () => {
    expect(toMappingInput({ ...emptyMappingForm(), priority: ' ' }).priority).toBeNaN();
  });
});

describe('filters', () => {
  const all = [
    mapping({ id: 'a' }),
    mapping({ id: 'b', positionCode: 'CH_CHAPLAIN', role: null, active: false }),
    mapping({ id: 'c', positionCode: 'NAT_X', role: 'nat_coord', scopeLevel: 'national' }),
  ];

  it('parses the URL and ignores unknown values', () => {
    expect(parseMappingsQuery(new URLSearchParams('role=sysadmin&level=self&active=1'))).toEqual({
      q: '',
      role: 'all',
      level: 'all',
      activeOnly: true,
    });
  });

  it('filters by text, role, level and activity', () => {
    const q = (s: string) =>
      filterMappings(all, parseMappingsQuery(new URLSearchParams(s))).map((m) => m.id);
    expect(q('')).toEqual(['a', 'b', 'c']);
    expect(q('q=chaplain')).toEqual(['b']);
    expect(q('role=none')).toEqual(['b']);
    expect(q('role=nat_coord')).toEqual(['c']);
    expect(q('level=national')).toEqual(['c']);
    expect(q('active=1')).toEqual(['a', 'c']);
  });
});
