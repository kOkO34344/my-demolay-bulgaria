import { describe, expect, it } from 'vitest';

import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/data/errors';
import { db } from '@/data/store';
import type { PositionMappingInput } from '@/domain';

import { auditEntries, notificationsOf, signInAs, signInAsCustom } from '../testing';

import { createMockRoleRepository } from './roleRepository';

const roles = createMockRoleRepository();

const inspector: PositionMappingInput = {
  positionCode: 'NAT_INSPECTOR',
  positionTitle: { en: 'National Inspector', bg: 'Национален инспектор' },
  role: 'nat_coord',
  scopeLevel: 'national',
  priority: 50,
  active: true,
  notes: '',
};

async function fieldErrors(promise: Promise<unknown>): Promise<Record<string, string>> {
  const caught = await promise.catch((e: unknown) => e);
  expect(caught).toBeInstanceOf(ValidationError);
  return (caught as ValidationError).fieldErrors;
}

describe('mappings — M1 input rules', () => {
  it('rejects sysadmin, self, a bad level for the role, priority 1001 and a bad code', async () => {
    signInAs('sysadmin');
    expect(
      await fieldErrors(
        roles.createMapping({ ...inspector, role: 'sysadmin', scopeLevel: 'system' }),
      ),
    ).toEqual({ role: 'dbCore.errors.invalidInput' });
    expect(await fieldErrors(roles.createMapping({ ...inspector, scopeLevel: 'self' }))).toEqual({
      scopeLevel: 'validation.selectOption',
    });
    expect(
      await fieldErrors(
        roles.createMapping({ ...inspector, role: 'advisor', scopeLevel: 'chapter' }),
      ),
    ).toEqual({ scopeLevel: 'dbCore.errors.invalidScope' });
    expect(
      Object.keys(await fieldErrors(roles.createMapping({ ...inspector, priority: 1001 }))),
    ).toEqual(['priority']);
    expect(
      await fieldErrors(roles.createMapping({ ...inspector, positionCode: 'bad code' })),
    ).toEqual({
      positionCode: 'messages.validation.positionCodeFormat',
    });
  });

  it('accepts a null role with each of the four levels', async () => {
    signInAs('sysadmin');
    for (const [i, scopeLevel] of (
      ['chapter', 'multi_chapter', 'national', 'system'] as const
    ).entries()) {
      const created = await roles.createMapping({
        ...inspector,
        positionCode: 'CH_JUNIOR_STEWARD',
        role: null,
        scopeLevel,
        priority: i,
      });
      expect(created.role).toBeNull();
    }
  });
});

describe('mappings — M2 order of checks', () => {
  it('checks the permission before the existence on update and delete', async () => {
    signInAs('chapter_chairman');
    await expect(roles.updateMapping('missing', inspector)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(roles.deleteMapping('missing')).rejects.toBeInstanceOf(ForbiddenError);
    signInAs('sysadmin');
    await expect(roles.updateMapping('missing', inspector)).rejects.toBeInstanceOf(NotFoundError);
    await expect(roles.deleteMapping('missing')).rejects.toBeInstanceOf(NotFoundError);
  });

  it('every persona without role.mapping.manage is refused every write', async () => {
    for (const persona of [
      'chapter_secretary',
      'national_coordinator',
      'chapter_chairman',
    ] as const) {
      signInAs(persona);
      await expect(roles.createMapping(inspector)).rejects.toBeInstanceOf(ForbiddenError);
      await expect(roles.updateMapping('map-ch-secretary', inspector)).rejects.toBeInstanceOf(
        ForbiddenError,
      );
      await expect(roles.deleteMapping('map-ch-secretary')).rejects.toBeInstanceOf(ForbiddenError);
      await expect(roles.reapplyMappings()).rejects.toBeInstanceOf(ForbiddenError);
    }
  });
});

describe('mappings — M3 error keys and M6 audit', () => {
  it('uses the admin.errors keys', async () => {
    signInAs('sysadmin');
    await expect(
      roles.createMapping({ ...inspector, positionCode: 'CH_SECRETARY', priority: 100 }),
    ).rejects.toMatchObject({ reasonKey: 'admin.errors.mappingDuplicate' });
    await expect(roles.deleteMapping('map-ch-secretary')).rejects.toMatchObject({
      reasonKey: 'admin.errors.mappingInUse',
    });
    await expect(roles.deleteMapping('map-ch-secretary')).rejects.toBeInstanceOf(ConflictError);
  });

  it('writes the code and the role code to the audit entry', async () => {
    signInAs('sysadmin');
    const created = await roles.createMapping(inspector);
    const [entry] = auditEntries('mapping.created', created.id);
    expect(entry).toMatchObject({
      entityType: 'position_mapping',
      chapterId: null,
      summary: { params: { position: 'NAT_INSPECTOR', role: 'nat_coord' } },
      metadata: {
        positionCode: 'NAT_INSPECTOR',
        role: 'nat_coord',
        scopeLevel: 'national',
        active: true,
      },
    });
    await roles.updateMapping(created.id, { ...inspector, role: null, active: false });
    expect(auditEntries('mapping.updated', created.id)[0]?.summary).toMatchObject({
      params: { position: 'NAT_INSPECTOR', role: '' },
    });
    await roles.deleteMapping(created.id);
    expect(auditEntries('mapping.deleted', created.id)[0]?.summary).toMatchObject({
      params: { position: 'NAT_INSPECTOR' },
    });
  });
});

describe('mappings — M4 registry based reads', () => {
  it('lists the held unmapped codes from the registry seed and sorts by code', async () => {
    signInAs('sysadmin');
    const positions = await roles.listImportedPositions();
    const codes = positions.map((p) => p.code);
    expect(codes).toEqual([...codes].sort((a, b) => a.localeCompare(b)));
    expect(positions.find((p) => p.code === 'CH_SENIOR_DEACON')).toMatchObject({
      mappingId: null,
      memberCount: 1,
    });
    expect(positions.find((p) => p.code === 'NAT_INSPECTOR')).toMatchObject({
      mappingId: null,
      memberCount: 1,
    });
    expect(codes).not.toContain('CH_JUNIOR_STEWARD');
  });

  it('counts only the registry people of chapters the caller may read', async () => {
    signInAsCustom({
      base: 'chapter_chairman',
      roles: [{ role: 'ch_chairman', scope: { level: 'chapter', chapterIds: ['ch-1'] } }],
    });
    const positions = await roles.listImportedPositions();
    // The two held unmapped codes are in ch-2 and ch-4: still listed, with no visible holder.
    expect(positions.find((p) => p.code === 'CH_SENIOR_DEACON')).toMatchObject({
      mappingId: null,
      memberCount: 0,
    });
    expect(positions.find((p) => p.code === 'NAT_INSPECTOR')).toMatchObject({
      mappingId: null,
      memberCount: 0,
    });
    const secretary = positions.find((p) => p.code === 'CH_SECRETARY');
    const ch1Holders = db.count('registryPeople', (p) => {
      const chapter = db.get('registryChapterCodes', p.chapterCode)?.chapterId;
      return (
        p.positionCode === 'CH_SECRETARY' && p.registryStatus === 'active' && chapter === 'ch-1'
      );
    });
    expect(secretary?.memberCount).toBe(ch1Holders);
    const preview = await roles.previewMapping('CH_SECRETARY');
    expect(preview.affectedMemberCount).toBe(ch1Holders);
    expect((await roles.previewMapping('NAT_INSPECTOR')).affectedMemberCount).toBe(0);
  });

  it('previews from active registry people only', async () => {
    signInAs('sysadmin');
    expect(await roles.previewMapping('nat_inspector')).toMatchObject({
      matchedMapping: null,
      role: null,
      exampleScope: null,
      affectedMemberCount: 1,
    });
    db.update('registryPeople', db.require('members', 'u-b04', 'member').demId ?? '', {
      registryStatus: 'left',
    });
    expect((await roles.previewMapping('NAT_INSPECTOR')).affectedMemberCount).toBe(0);
    expect(
      (await roles.listImportedPositions()).find((p) => p.code === 'NAT_INSPECTOR'),
    ).toBeUndefined();
    const secretary = await roles.previewMapping('CH_SECRETARY');
    expect(secretary).toMatchObject({ role: 'ch_sec', exampleScope: { level: 'chapter' } });
  });

  it('reads need role.read', async () => {
    signInAs('active_member');
    await expect(roles.listImportedPositions()).rejects.toBeInstanceOf(ForbiddenError);
    await expect(roles.previewMapping('CH_SECRETARY')).rejects.toBeInstanceOf(ForbiddenError);
    for (const persona of ['chapter_chairman', 'national_coordinator'] as const) {
      signInAs(persona);
      await expect(roles.listMappings()).resolves.not.toHaveLength(0);
      await expect(roles.listImportedPositions()).resolves.not.toHaveLength(0);
    }
  });
});

describe('mappings — M5 reapply and M7 no side effects', () => {
  const holderRole = () =>
    db.find('roleAssignments', (a) => a.userId === 'u-b04' && a.endedAt === null);

  it('saving a mapping never changes anyone’s role', async () => {
    signInAs('sysadmin');
    const before = JSON.stringify(db.list('roleAssignments'));
    const created = await roles.createMapping(inspector);
    await roles.updateMapping(created.id, { ...inspector, role: 'nat_mc', priority: 70 });
    expect(JSON.stringify(db.list('roleAssignments'))).toBe(before);
  });

  it('applies the mapped role to the identity-matched holder, with audit and notification', async () => {
    signInAs('sysadmin');
    await roles.createMapping(inspector);
    expect(holderRole().filter((a) => a.source === 'mapping')).toHaveLength(0);
    const notificationsBefore = notificationsOf('u-b04').length;
    expect(await roles.reapplyMappings('nat_inspector')).toEqual({ changed: 1 });
    expect(holderRole().filter((a) => a.source === 'mapping')).toMatchObject([
      { role: 'nat_coord', scope: { level: 'national' } },
    ]);
    expect(auditEntries('role.assigned', 'ra-u-b04-pos')).toHaveLength(1);
    expect(auditEntries('role.assigned', 'ra-u-b04-pos')[0]?.summary).toMatchObject({
      key: 'messages.audit.roleSynced',
    });
    const notifications = notificationsOf('u-b04');
    expect(notifications).toHaveLength(notificationsBefore + 1);
    expect(notifications[0]).toMatchObject({ category: 'chapter', link: null });
    // Nothing is left to change.
    expect(await roles.reapplyMappings()).toEqual({ changed: 0 });
  });

  it('ends the mapped role when the mapping is deactivated and writes role.removed', async () => {
    signInAs('sysadmin');
    const created = await roles.createMapping(inspector);
    await roles.reapplyMappings();
    await roles.updateMapping(created.id, { ...inspector, active: false });
    // The only mapping for the code is now inactive: the office carries no role.
    expect(await roles.reapplyMappings()).toEqual({ changed: 1 });
    expect(auditEntries('role.removed', 'ra-u-b04-pos')).toHaveLength(1);
  });

  it('leaves manual roles alone and ignores an identity mismatch', async () => {
    signInAs('sysadmin');
    await roles.createMapping(inspector);
    const manual = db.find('roleAssignments', (a) => a.source === 'manual' && a.endedAt === null);
    const person = db.require(
      'registryPeople',
      db.require('members', 'u-b04', 'member').demId ?? '',
      'person',
    );
    db.update('registryPeople', person.id, { identityKey: 'someone-else' });
    expect(await roles.reapplyMappings()).toEqual({ changed: 0 });
    expect(holderRole().filter((a) => a.source === 'mapping')).toHaveLength(0);
    expect(
      db.find('registryExceptions', (e) => e.kind === 'identity_mismatch').length,
    ).toBeGreaterThan(0);
    expect(db.find('roleAssignments', (a) => a.source === 'manual' && a.endedAt === null)).toEqual(
      manual,
    );
  });

  it('needs both permissions and a well formed code', async () => {
    // The Executive Director manages the registry import but not mappings.
    signInAsCustom({
      base: 'national_coordinator',
      roles: [{ role: 'exec_director', scope: { level: 'national' } }],
    });
    await expect(roles.reapplyMappings()).rejects.toMatchObject({
      permission: 'role.mapping.manage',
    });
    signInAs('sysadmin');
    expect(Object.keys(await fieldErrors(roles.reapplyMappings('bad code')))).toEqual([
      'positionCode',
    ]);
  });

  it('changes nothing without registry data', async () => {
    signInAs('sysadmin');
    for (const person of db.list('registryPeople')) db.remove('registryPeople', person.id);
    expect(await roles.reapplyMappings()).toEqual({ changed: 0 });
  });
});
