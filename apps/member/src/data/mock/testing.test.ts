import { describe, expect, it } from 'vitest';

import { can } from '@/auth/policy';
import { NATIONAL_SCOPE } from '@/auth/scope';
import { db } from '@/data/store';

import type { SpecialAssignment } from '@/domain';

import { signInAsCustom } from './testing';

describe('signInAsCustom', () => {
  it('replaces the base persona roles with fresh rows and removes ended ones', () => {
    const before = db.find('roleAssignments', (a) => a.userId === 'u-officer');
    expect(before.length).toBeGreaterThan(0);

    const session = signInAsCustom({
      base: 'chapter_secretary',
      roles: [{ role: 'exec_director', scope: NATIONAL_SCOPE }],
    });

    const rows = db.find('roleAssignments', (a) => a.userId === 'u-officer');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ role: 'exec_director', endedAt: null });
    expect(before.map((r) => r.id)).not.toContain(rows[0]?.id);
    expect(session.user.id).toBe('u-officer');
    expect(session.subject.roles).toEqual([{ role: 'exec_director', scope: NATIONAL_SCOPE }]);
  });

  it('defaults to active_member, leaves other users alone and sets the member type', () => {
    const officerRows = db.find('roleAssignments', (a) => a.userId === 'u-officer');
    const session = signInAsCustom({ roles: [], memberType: 'senior' });
    expect(session.user.id).toBe('u-member');
    expect(session.subject.roles).toEqual([]);
    expect(session.subject.memberType).toBe('senior');
    expect(db.find('roleAssignments', (a) => a.userId === 'u-officer')).toEqual(officerRows);
  });

  it('lets exec_director alone, and not nat_rep alone, answer the helpdesk', () => {
    const exec = signInAsCustom({ roles: [{ role: 'exec_director', scope: NATIONAL_SCOPE }] });
    expect(can(exec.subject, 'helpdesk.answer')).toBe(true);
    const rep = signInAsCustom({ roles: [{ role: 'nat_rep', scope: NATIONAL_SCOPE }] });
    expect(can(rep.subject, 'helpdesk.answer')).toBe(false);
  });

  const grant = (id: string, userId: string): SpecialAssignment => ({
    id,
    userId,
    permission: 'helpdesk.answer',
    scope: NATIONAL_SCOPE,
    startsAt: '2026-01-01T00:00:00.000Z',
    endsAt: '2027-01-01T00:00:00.000Z',
    reason: 'test',
    approverId: 'u-officer',
    createdBy: 'u-officer',
    createdAt: '2026-01-01T00:00:00.000Z',
    revokedAt: null,
    revokedBy: null,
    revokeReason: null,
  });

  it('replaces the base user special assignments with fresh ids', () => {
    db.upsert('specialAssignments', grant('sa-old', 'u-member'));
    db.upsert('specialAssignments', grant('sa-other', 'u-officer'));
    signInAsCustom({ specialAssignments: [grant('given-id', 'someone-else')] });
    const rows = db.find('specialAssignments', (a) => a.userId === 'u-member');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).not.toBe('sa-old');
    expect(rows[0]?.id).not.toBe('given-id');
    expect(rows[0]?.permission).toBe('helpdesk.answer');
    expect(db.find('specialAssignments', (a) => a.id === 'sa-other')).toHaveLength(1);
  });

  it('keeps seeded roles and special assignments when both are omitted', () => {
    db.upsert('specialAssignments', grant('sa-keep', 'u-member'));
    const roles = db.find('roleAssignments', (a) => a.userId === 'u-member');
    signInAsCustom({});
    expect(db.find('specialAssignments', (a) => a.id === 'sa-keep')).toHaveLength(1);
    expect(db.find('roleAssignments', (a) => a.userId === 'u-member')).toEqual(roles);
  });
});
