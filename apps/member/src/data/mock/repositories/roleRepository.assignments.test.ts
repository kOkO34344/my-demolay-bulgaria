import { describe, expect, it } from 'vitest';

import { can } from '@/auth/policy';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/data/errors';
import { db, requireSubject } from '@/data/store';
import type { DemoPersonaId, RoleAssignmentInput, SpecialAssignmentInput } from '@/domain';
import { clock } from '@/lib/clock';

import { auditEntries, notificationsOf, signInAs, signInAsUser } from '../testing';

import { createMockRoleRepository } from './roleRepository';

const roles = createMockRoleRepository();

const days = (n: number) => new Date(clock.now().getTime() + n * 86_400_000).toISOString();

const roleInput = (overrides: Partial<RoleAssignmentInput> = {}): RoleAssignmentInput => ({
  userId: 'u-s07',
  role: 'ch_treas',
  scope: { level: 'chapter', chapterIds: ['ch-1'] },
  reason: 'Covers the Treasurer for the autumn term.',
  ...overrides,
});

const special = (overrides: Partial<SpecialAssignmentInput> = {}): SpecialAssignmentInput => ({
  userId: 'u-s05',
  permission: 'event.create',
  scope: { level: 'chapter', chapterIds: ['ch-1'] },
  startsAt: days(0),
  endsAt: days(30),
  reason: 'Organising the charity run with the Almoner.',
  approverId: 'u-advisor',
  ...overrides,
});

const catchError = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (e: unknown) => e,
  );

describe('assignRole (S1 to S4, S6, S7)', () => {
  it('adds a manual row with a generated id, an audit entry on the user id and a notification', async () => {
    signInAs('sysadmin');
    const assignment = await roles.assignRole(roleInput());
    expect(assignment).toMatchObject({ source: 'manual', mappingId: null, assignedBy: 'u-admin' });
    expect(assignment.id).toMatch(/^ra-/);
    expect(assignment.id).not.toBe('ra-u-s07-ch_treas');
    const [entry] = auditEntries('role.assigned', 'u-s07');
    expect(entry).toMatchObject({
      entityType: 'role_assignment',
      chapterId: 'ch-1',
      metadata: {
        assignmentId: assignment.id,
        role: 'ch_treas',
        scopeLevel: 'chapter',
        source: 'manual',
        chapterIds: ['ch-1'],
      },
    });
    expect(notificationsOf('u-s07')[0]).toMatchObject({ category: 'chapter', link: null });
  });

  it('refuses a second open manual row for the same role, but not beside a mapping row', async () => {
    signInAs('sysadmin');
    await roles.assignRole(roleInput());
    const again = await catchError(roles.assignRole(roleInput()));
    expect(again).toBeInstanceOf(ConflictError);
    expect(again).toMatchObject({ reasonKey: 'admin.errors.roleAlreadyHeld' });
    // u-s04 holds ch_treas through the position mapping; a manual row of the same role is fine.
    await expect(roles.assignRole(roleInput({ userId: 'u-s04' }))).resolves.toMatchObject({
      source: 'manual',
    });
  });

  it('target must be active and not a parent', async () => {
    signInAs('sysadmin');
    for (const userId of ['u-s11', 'u-s10', 'u-par1']) {
      await expect(roles.assignRole(roleInput({ userId }))).rejects.toMatchObject({
        reason: 'invalid_transition',
      });
    }
    await expect(roles.assignRole(roleInput({ userId: 'u-nobody' }))).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it('validates the reason, the scope and the chapter first', async () => {
    signInAs('sysadmin');
    const short = await catchError(roles.assignRole(roleInput({ reason: 'ok' })));
    expect(short).toBeInstanceOf(ValidationError);
    const unknown = await catchError(
      roles.assignRole(roleInput({ scope: { level: 'chapter', chapterIds: ['ch-99'] } })),
    );
    expect((unknown as ValidationError).fieldErrors).toEqual({
      'scope.chapterIds': 'messages.validation.unknownChapter',
    });
  });

  it('maps the denial reasons: self is self_action, a sysadmin role needs system scope', async () => {
    signInAs('sysadmin');
    await expect(
      roles.assignRole(roleInput({ userId: 'u-admin', role: 'ch_sec' })),
    ).rejects.toMatchObject({ reason: 'self_action' });
    await expect(
      roles.assignRole(roleInput({ role: 'sysadmin', scope: { level: 'system' } })),
    ).resolves.toMatchObject({ role: 'sysadmin' });
  });
});

describe('removeRole (S4)', () => {
  it('ends a manual role; the end shows who ended it and why', async () => {
    signInAs('sysadmin');
    const assignment = await roles.assignRole(roleInput());
    const ended = await roles.removeRole({
      assignmentId: assignment.id,
      reason: 'The term ended early.',
    });
    expect(ended.endedAt).not.toBeNull();
    const [removedEntry] = auditEntries('role.removed', 'u-s07');
    expect(auditEntries('role.removed', 'u-s07')).toHaveLength(1);
    // Row R1: the chapter ids are a list, as SQL writes them (the drawer's allowlist never shows them).
    expect(removedEntry?.metadata.chapterIds).toEqual(['ch-1']);
    expect((await roles.listAssignments({ userId: 'u-s07' })).map((a) => a.id)).not.toContain(
      assignment.id,
    );
    const history = await roles.listAssignments({ userId: 'u-s07', includeEnded: true });
    expect(history.find((a) => a.id === assignment.id)).toMatchObject({
      endedBy: { id: 'u-admin' },
      endedReason: 'The term ended early.',
    });
    await expect(
      roles.removeRole({ assignmentId: assignment.id, reason: 'Twice is too many.' }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('refuses a role that comes from a position mapping', async () => {
    signInAs('sysadmin');
    await expect(
      roles.removeRole({ assignmentId: 'ra-u-s02-pos', reason: 'Trying to end a mapped role.' }),
    ).rejects.toMatchObject({ reason: 'invalid_transition' });
  });

  it('keeps the last system administrator', async () => {
    signInAs('sysadmin');
    const error = await catchError(
      roles.removeRole({ assignmentId: 'ra-u-admin-sysadmin', reason: 'Removing myself.' }),
    );
    expect(error).toBeInstanceOf(ConflictError);
    expect(error).toMatchObject({ reasonKey: 'dbCore.errors.lastAdmin' });
  });

  it('refuses a read-only caller before it reports the last administrator', async () => {
    signInAs('national_coordinator');
    await expect(
      roles.removeRole({ assignmentId: 'ra-u-admin-sysadmin', reason: 'Not mine to end.' }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(db.get('roleAssignments', 'ra-u-admin-sysadmin')?.endedAt).toBeNull();
  });

  it('checks the reason first', async () => {
    signInAs('sysadmin');
    await expect(
      roles.removeRole({ assignmentId: 'ra-u-v03-ch_sec', reason: '' }),
    ).rejects.toBeInstanceOf(ValidationError);
  });
});

describe('listAssignments (S5)', () => {
  it('returns views with names and chapters, newest first', async () => {
    signInAs('sysadmin');
    const rows = await roles.listAssignments();
    expect(rows).toHaveLength(db.count('roleAssignments', (a) => a.endedAt === null));
    const secretary = rows.find((a) => a.id === 'ra-u-officer-pos');
    expect(secretary).toMatchObject({ memberChapterId: 'ch-1', endedBy: null, endedReason: null });
    expect(secretary?.member.id).toBe('u-officer');
    const times = rows.map((a) => a.assignedAt);
    expect(times).toEqual([...times].sort().reverse());
  });

  it('reads in scope: the chairman sees ch-1, the coordinator every chapter', async () => {
    signInAs('chapter_chairman');
    const own = await roles.listAssignments();
    expect(new Set(own.map((a) => a.memberChapterId))).toEqual(new Set(['ch-1']));
    signInAs('national_coordinator');
    const all = await roles.listAssignments();
    expect(new Set(all.map((a) => a.memberChapterId)).size).toBeGreaterThan(1);
  });
});

describe('persona matrix', () => {
  const noRead: DemoPersonaId[] = [
    'active_member',
    'parent',
    'chapter_secretary',
    'chapter_treasurer',
  ];
  const readOnly: DemoPersonaId[] = ['chapter_chairman', 'national_coordinator'];

  it('reads need role.read', async () => {
    for (const persona of noRead) {
      signInAs(persona);
      await expect(roles.listAssignments()).rejects.toBeInstanceOf(ForbiddenError);
      await expect(roles.listSpecialAssignments()).rejects.toBeInstanceOf(ForbiddenError);
    }
    for (const persona of [...readOnly, 'sysadmin' as const]) {
      signInAs(persona);
      await expect(roles.listAssignments()).resolves.toBeInstanceOf(Array);
      await expect(roles.listSpecialAssignments()).resolves.toBeInstanceOf(Array);
    }
  });

  it('writes need role.assign', async () => {
    for (const persona of [...noRead, ...readOnly]) {
      signInAs(persona);
      await expect(catchError(roles.assignRole(roleInput()))).resolves.toBeInstanceOf(Error);
      await expect(
        roles.removeRole({ assignmentId: 'ra-u-v03-ch_sec', reason: 'No right to do this.' }),
      ).rejects.toBeInstanceOf(Error);
      await expect(roles.createSpecialAssignment(special())).rejects.toBeInstanceOf(Error);
      await expect(
        roles.revokeSpecialAssignment('sa-welcome-pack', 'No right to do this.'),
      ).rejects.toBeInstanceOf(Error);
    }
    // Nothing changed.
    expect(db.get('roleAssignments', 'ra-u-v03-ch_sec')?.endedAt).toBeNull();
    expect(db.get('specialAssignments', 'sa-welcome-pack')?.revokedAt).toBeNull();
  });
});

describe('special assignments (S10 to S16)', () => {
  it('creates one with a view, an audit entry on the user id and a notification', async () => {
    signInAs('sysadmin');
    const created = await roles.createSpecialAssignment(special());
    expect(created).toMatchObject({
      userId: 'u-s05',
      approverId: 'u-advisor',
      createdBy: 'u-admin',
    });
    const [entry] = auditEntries('special_assignment.created', 'u-s05');
    expect(entry).toMatchObject({
      entityType: 'special_assignment',
      metadata: {
        assignmentId: created.id,
        permission: 'event.create',
        scopeLevel: 'chapter',
        approverId: 'u-advisor',
      },
    });
    expect(notificationsOf('u-s05')[0]).toMatchObject({ category: 'chapter', link: null });
    const list = await roles.listSpecialAssignments();
    expect(list.find((s) => s.id === created.id)).toMatchObject({
      state: 'active',
      member: { id: 'u-s05' },
      memberChapterId: 'ch-1',
    });
  });

  it('refuses a permission outside the allowlist as permission_denied', async () => {
    signInAs('sysadmin');
    await expect(
      roles.createSpecialAssignment(special({ permission: 'post.publish' })),
    ).rejects.toMatchObject({ reason: 'permission_denied' });
    await expect(
      roles.createSpecialAssignment(special({ permission: 'role.assign' })),
    ).rejects.toMatchObject({ reason: 'permission_denied' });
  });

  it('allows exactly 180 days and refuses 181 or an end in the past', async () => {
    signInAs('sysadmin');
    const start = days(0);
    const at = (n: number) => new Date(Date.parse(start) + n * 86_400_000).toISOString();
    await expect(
      roles.createSpecialAssignment(special({ startsAt: start, endsAt: at(180) })),
    ).resolves.toHaveProperty('id');
    for (const endsAt of [at(181), days(-2)]) {
      const error = await catchError(
        roles.createSpecialAssignment(special({ startsAt: days(-10), endsAt })),
      );
      expect((error as ValidationError).fieldErrors).toEqual({
        endsAt: 'dbCore.errors.invalidDuration',
      });
    }
  });

  it('the target must be active and visible; a parent is invalid_transition; self is refused', async () => {
    signInAs('sysadmin');
    await expect(
      roles.createSpecialAssignment(special({ userId: 'u-s11' })),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      roles.createSpecialAssignment(special({ userId: 'u-par1' })),
    ).rejects.toMatchObject({ reason: 'invalid_transition' });
    await expect(
      roles.createSpecialAssignment(special({ userId: 'u-admin' })),
    ).rejects.toMatchObject({ reason: 'self_action' });
  });

  it('the approver is an active member who is neither the target nor the caller', async () => {
    signInAs('sysadmin');
    for (const approverId of ['u-admin', 'u-s10', 'u-nobody']) {
      const error = await catchError(roles.createSpecialAssignment(special({ approverId })));
      expect((error as ValidationError).fieldErrors).toEqual({
        approverId: 'admin.errors.invalidApprover',
      });
    }
    const target = await catchError(
      roles.createSpecialAssignment(special({ approverId: 'u-s05' })),
    );
    expect((target as ValidationError).fieldErrors).toEqual({
      approverId: 'messages.validation.approverIsRecipient',
    });
  });

  it('a chapter scope needs one existing chapter', async () => {
    signInAs('sysadmin');
    const unknown = await catchError(
      roles.createSpecialAssignment(
        special({ scope: { level: 'chapter', chapterIds: ['ch-99'] } }),
      ),
    );
    expect((unknown as ValidationError).fieldErrors).toEqual({
      'scope.chapterIds': 'messages.validation.unknownChapter',
    });
    const none = await catchError(
      roles.createSpecialAssignment(
        special({ scope: { level: 'multi_chapter', chapterIds: ['ch-1'] } }),
      ),
    );
    expect(none).toBeInstanceOf(ValidationError);
  });

  it('revoke checks the reason first, then state; the effect is immediate', async () => {
    signInAs('sysadmin');
    const created = await roles.createSpecialAssignment(special({ userId: 'u-s08' }));
    await expect(roles.revokeSpecialAssignment('sa-nope', 'ok')).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(roles.revokeSpecialAssignment('sa-nope', 'No such grant.')).rejects.toBeInstanceOf(
      NotFoundError,
    );
    signInAsUser('u-s08');
    expect(can(requireSubject(), 'event.create', { chapterId: 'ch-1' })).toBe(true);
    signInAs('sysadmin');
    await roles.revokeSpecialAssignment(created.id, 'The concert was cancelled.');
    expect(auditEntries('special_assignment.revoked', 'u-s08')).toHaveLength(1);
    await expect(
      roles.revokeSpecialAssignment(created.id, 'Revoking twice now.'),
    ).rejects.toMatchObject({ reason: 'invalid_transition' });
    signInAsUser('u-s08');
    expect(can(requireSubject(), 'event.create', { chapterId: 'ch-1' })).toBe(false);
  });

  it('lists active and scheduled by default and everything on request; the seeds are allowlisted', async () => {
    signInAs('sysadmin');
    const current = await roles.listSpecialAssignments();
    expect(current.map((s) => s.state).every((s) => s === 'active' || s === 'scheduled')).toBe(
      true,
    );
    const all = await roles.listSpecialAssignments({ includeInactive: true });
    expect(new Set(all.map((s) => s.state))).toEqual(
      new Set(['active', 'scheduled', 'expired', 'revoked']),
    );
    expect(all.find((s) => s.id === 'sa-conference-comms')).toMatchObject({
      permission: 'post.create',
      scope: { level: 'national' },
      state: 'scheduled',
    });
    expect(all.find((s) => s.id === 'sa-plovdiv-publish')).toMatchObject({
      permission: 'post.submit',
      state: 'revoked',
    });
  });

  it('the chairman reads the special assignments of ch-1 members only', async () => {
    signInAs('chapter_chairman');
    const rows = await roles.listSpecialAssignments({ includeInactive: true });
    expect(new Set(rows.map((s) => s.memberChapterId))).toEqual(new Set(['ch-1']));
  });
});
