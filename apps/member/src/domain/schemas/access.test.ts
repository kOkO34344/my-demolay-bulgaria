import { describe, expect, it } from 'vitest';

import { positionMappingInputSchema } from './access';

/** Field path → message key of the first issue per path. */
function issues(result: {
  success: boolean;
  error?: { issues: Array<{ path: PropertyKey[]; message: string }> };
}) {
  const out: Record<string, string> = {};
  for (const issue of result.error?.issues ?? []) {
    out[issue.path.map(String).join('.')] ??= issue.message;
  }
  return out;
}

const valid = {
  positionCode: 'CH_TREASURER',
  positionTitle: { en: 'Treasurer', bg: 'Ковчежник' },
  role: 'ch_treas',
  scopeLevel: 'chapter',
  priority: 100,
  active: true,
  notes: '',
};

describe('positionMappingInputSchema', () => {
  it('upper-cases and trims the code', () => {
    expect(
      positionMappingInputSchema.parse({ ...valid, positionCode: ' ch_treasurer ' }).positionCode,
    ).toBe('CH_TREASURER');
  });

  it('rejects sysadmin and self', () => {
    expect(
      issues(
        positionMappingInputSchema.safeParse({ ...valid, role: 'sysadmin', scopeLevel: 'system' }),
      ),
    ).toEqual({ role: 'dbCore.errors.invalidInput' });
    expect(issues(positionMappingInputSchema.safeParse({ ...valid, scopeLevel: 'self' }))).toEqual({
      scopeLevel: 'validation.selectOption',
    });
  });

  it('rejects priority 1001, a bad code and a level the role does not allow', () => {
    expect(
      Object.keys(issues(positionMappingInputSchema.safeParse({ ...valid, priority: 1001 }))),
    ).toEqual(['priority']);
    expect(issues(positionMappingInputSchema.safeParse({ ...valid, positionCode: '1-x' }))).toEqual(
      {
        positionCode: 'messages.validation.positionCodeFormat',
      },
    );
    expect(
      issues(positionMappingInputSchema.safeParse({ ...valid, scopeLevel: 'national' })),
    ).toEqual({
      scopeLevel: 'dbCore.errors.invalidScope',
    });
  });

  it('accepts a null role with each of the four levels', () => {
    for (const scopeLevel of ['chapter', 'multi_chapter', 'national', 'system']) {
      expect(
        positionMappingInputSchema.safeParse({ ...valid, role: null, scopeLevel }).success,
      ).toBe(true);
    }
  });
});
