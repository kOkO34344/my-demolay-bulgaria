import { describe, expect, it } from 'vitest';

import {
  positionMappingInputSchema,
  roleAssignmentInputSchema,
  roleRemovalInputSchema,
  specialAssignmentInputSchema,
} from './access';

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

const DAY = 86_400_000;
const START = Date.parse('2026-10-01T09:00:00.000Z');
const iso = (offsetDays: number) => new Date(START + offsetDays * DAY).toISOString();

const validSpecial = {
  userId: 'u-s05',
  permission: 'event.create',
  scope: { level: 'chapter', chapterIds: ['ch-1'] },
  startsAt: iso(0),
  endsAt: iso(30),
  reason: 'Organising the charity run.',
  approverId: 'u-advisor',
};

describe('roleAssignmentInputSchema', () => {
  const validRole = {
    userId: 'u-s07',
    role: 'ch_treas',
    scope: { level: 'chapter', chapterIds: ['ch-1'] },
    reason: 'Covers the Treasurer this term.',
  };

  it('accepts a role at a scope level the role allows', () => {
    expect(roleAssignmentInputSchema.safeParse(validRole).success).toBe(true);
  });

  it('rejects a scope level the role cannot have and a short reason', () => {
    expect(
      issues(roleAssignmentInputSchema.safeParse({ ...validRole, scope: { level: 'national' } })),
    ).toEqual({ 'scope.level': 'messages.validation.scopeNotAllowedForRole' });
    expect(issues(roleAssignmentInputSchema.safeParse({ ...validRole, reason: 'ok' }))).toEqual({
      reason: 'validation.tooShort|{"count":5}',
    });
  });

  it('requires a reason of 5 to 500 characters to end a role', () => {
    expect(
      roleRemovalInputSchema.safeParse({ assignmentId: 'ra-1', reason: 'Term over.' }).success,
    ).toBe(true);
    expect(
      roleRemovalInputSchema.safeParse({ assignmentId: 'ra-1', reason: 'x'.repeat(501) }).success,
    ).toBe(false);
  });
});

describe('specialAssignmentInputSchema', () => {
  it('accepts exactly 180 days and rejects 181', () => {
    expect(
      specialAssignmentInputSchema.safeParse({ ...validSpecial, endsAt: iso(180) }).success,
    ).toBe(true);
    expect(
      issues(specialAssignmentInputSchema.safeParse({ ...validSpecial, endsAt: iso(181) })),
    ).toEqual({ endsAt: 'dbCore.errors.invalidDuration' });
  });

  it('rejects an end before the start', () => {
    expect(
      issues(specialAssignmentInputSchema.safeParse({ ...validSpecial, endsAt: iso(-1) })),
    ).toEqual({ endsAt: 'validation.endBeforeStart' });
  });

  it('rejects a permission outside the ten allowlisted ones', () => {
    expect(
      issues(
        specialAssignmentInputSchema.safeParse({ ...validSpecial, permission: 'post.publish' }),
      ),
    ).toEqual({ permission: 'validation.selectOption' });
  });

  it('rejects the member as their own approver', () => {
    expect(
      issues(specialAssignmentInputSchema.safeParse({ ...validSpecial, approverId: 'u-s05' })),
    ).toEqual({ approverId: 'messages.validation.approverIsRecipient' });
  });
});
