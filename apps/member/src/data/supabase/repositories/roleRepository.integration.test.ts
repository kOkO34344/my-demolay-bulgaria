/// <reference types="node" />
/**
 * M4a.10 integration test: roles, special assignments and position mappings against the local full
 * stack (`npm run test:integration -- role`). The real adapter, signed in as the fixture personas:
 * SQL decides who may read, assign, map and revoke.
 */
import { afterAll, describe, expect, it } from 'vitest';

import { ForbiddenError } from '@/data/errors';
import { idempotent } from '@/data/requestId';
import { clock } from '@/lib/clock';
import { personaTable } from '@/test/stack/env';

import { closeSignIns, signInPersona } from '../testing/stackSignIn';

const CH1 = 'c0a00000-0000-4000-8000-000000000001';

afterAll(() => closeSignIns());

const run = Date.now().toString(36);
const days = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();
const idOf = (key: string) => personaTable()[key]!.id;

describe('role assignments against the stack', () => {
  it('u-admin reads assignments with names; u-national-officer sees names without roster access', async () => {
    const admin = (await signInPersona('u-admin')).repositories;
    const all = await admin.roles.listAssignments();
    expect(all.length).toBeGreaterThan(3);
    expect(all.every((view) => view.member.displayName.en.length > 0)).toBe(true);

    const officer = (await signInPersona('u-national-officer')).repositories;
    const seen = await officer.roles.listAssignments();
    expect(seen.length).toBeGreaterThan(0);
    // Names come from `members_select_staff`; no neutral "Member" label for a readable person.
    expect(seen.filter((view) => view.member.displayName.en !== 'Member').length).toBeGreaterThan(
      0,
    );
  });

  it('u-advisor reads the roles of ch-1 and may not assign', async () => {
    const advisor = (await signInPersona('u-advisor')).repositories;
    const rows = await advisor.roles.listAssignments({ chapterId: CH1 });
    expect(rows.length).toBeGreaterThan(0);
    const error = await advisor.roles
      .assignRole({
        userId: idOf('x-adult-member'),
        role: 'ch_jc',
        scope: { level: 'chapter', chapterIds: [CH1] },
        reason: `Not allowed ${run}`,
      })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ForbiddenError);
  });

  it('u-admin assigns a role, sees it, and ends it with the reason kept', async () => {
    const admin = (await signInPersona('u-admin')).repositories;
    const target = idOf('x-adult-member');
    const assigned = await idempotent(() =>
      admin.roles.assignRole({
        userId: target,
        role: 'ch_jc',
        scope: { level: 'chapter', chapterIds: [CH1] },
        reason: `Integration ${run}`,
      }),
    );
    expect(assigned).toMatchObject({
      userId: target,
      role: 'ch_jc',
      source: 'manual',
      endedAt: null,
    });
    const open = await admin.roles.listAssignments({ userId: target });
    expect(open.map((view) => view.id)).toContain(assigned.id);

    const ended = await idempotent(() =>
      admin.roles.removeRole({ assignmentId: assigned.id, reason: `Done ${run}` }),
    );
    expect(ended.endedAt).not.toBeNull();
    const history = await admin.roles.listAssignments({ userId: target, includeEnded: true });
    expect(history.find((view) => view.id === assigned.id)).toMatchObject({
      endedReason: `Done ${run}`,
      endedBy: { displayName: { en: expect.any(String) as string } },
    });
  });
});

describe('special assignments against the stack', () => {
  it('u-admin creates (with an approver) and revokes; the derived state follows', async () => {
    const admin = (await signInPersona('u-admin')).repositories;
    const target = idOf('x-adult-member');
    const created = await idempotent(() =>
      admin.roles.createSpecialAssignment({
        userId: target,
        permission: 'event.create',
        scope: { level: 'chapter', chapterIds: [CH1] },
        startsAt: days(0),
        endsAt: days(14),
        reason: `Camp ${run}`,
        approverId: idOf('u-national-officer'),
      }),
    );
    expect(created.revokedAt).toBeNull();
    const views = await admin.roles.listSpecialAssignments({
      userId: target,
      includeInactive: true,
    });
    const mine = views.find((view) => view.id === created.id);
    expect(mine?.state).toMatch(/active|scheduled/);
    expect(clock.now().getTime()).toBeGreaterThan(0);

    await idempotent(() => admin.roles.revokeSpecialAssignment(created.id, `Done ${run}`));
    const after = await admin.roles.listSpecialAssignments({
      userId: target,
      includeInactive: true,
    });
    expect(after.find((view) => view.id === created.id)?.state).toBe('revoked');
  });

  it('u-officer is refused', async () => {
    const officer = (await signInPersona('u-officer')).repositories;
    const error = await officer.roles
      .createSpecialAssignment({
        userId: idOf('x-adult-member'),
        permission: 'event.create',
        scope: { level: 'chapter', chapterIds: [CH1] },
        startsAt: days(0),
        endsAt: days(14),
        reason: `Nope ${run}`,
        approverId: idOf('u-admin'),
      })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ForbiddenError);
  });
});

describe('position mappings against the stack', () => {
  it('u-admin creates, edits and deletes a mapping; x-nat-officer cannot map', async () => {
    const admin = (await signInPersona('u-admin')).repositories;
    const code = `CH_IT_${run.toUpperCase().replace(/[^A-Z0-9]/g, '')}`;
    const input = {
      positionCode: code,
      positionTitle: { en: `Test ${run}`, bg: `Тест ${run}` },
      role: null,
      scopeLevel: 'chapter' as const,
      priority: 10,
      active: true,
      notes: '',
    };
    const created = await idempotent(() => admin.roles.createMapping(input));
    expect(created.positionCode).toBe(code);
    const updated = await idempotent(() =>
      admin.roles.updateMapping(created.id, { ...input, priority: 11 }),
    );
    expect(updated.priority).toBe(11);
    const listed = await admin.roles.listMappings();
    expect(listed.find((m) => m.id === created.id)?.priority).toBe(11);
    const preview = await admin.roles.previewMapping(code);
    expect(preview.positionCode).toBe(code);
    expect((await admin.roles.listImportedPositions()).length).toBeGreaterThan(0);

    const secretary = (await signInPersona('x-nat-officer')).repositories;
    expect(
      await secretary.roles
        .createMapping({ ...input, positionCode: `${code}X` })
        .catch((e: unknown) => e),
    ).toBeInstanceOf(ForbiddenError);

    await idempotent(() => admin.roles.deleteMapping(created.id));
    expect((await admin.roles.listMappings()).some((m) => m.id === created.id)).toBe(false);
  });
});
