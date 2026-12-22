/// <reference types="node" />
/**
 * M4a.10 integration test: roles, special assignments and position mappings against the local full
 * stack (`npm run test:integration -- role`). Signs in as the fixture personas and runs the real
 * adapter, so SQL decides who may assign what.
 */
import { afterAll, describe, expect, it } from 'vitest';

import { ConflictError, ForbiddenError, ValidationError } from '@/data/errors';
import type { Repositories } from '@/data/repositories';
import { idempotent } from '@/data/requestId';
import type { PositionMappingInput } from '@/domain';
import { e2eCredentials, personaTable, stackEnv } from '@/test/stack/env';

import { createSupabaseClient, createSwitchableStorage } from '../client';
import { createSupabaseRepositories } from '../index';
import type { SupabaseDeps } from '../rpc';
import { createUrlSigner } from '../storage';

const CH1 = 'c0a00000-0000-4000-8000-000000000001';
const open: SupabaseDeps[] = [];

async function signIn(key: string): Promise<Repositories> {
  const record = personaTable()[key];
  if (!record) throw new Error(`unknown persona ${key}`);
  const env = stackEnv();
  const storage = createSwitchableStorage();
  const client = createSupabaseClient(
    { supabaseUrl: env.SUPABASE_URL, supabaseAnonKey: env.SUPABASE_ANON_KEY },
    { storage, autoRefreshToken: false },
  );
  const deps: SupabaseDeps = {
    client,
    env: { contractCheck: true, functionsEnabled: false },
    storage,
    signer: createUrlSigner(client),
  };
  open.push(deps);
  const repositories = createSupabaseRepositories(deps);
  await repositories.auth.login({
    username: record.email,
    password: e2eCredentials().password,
    remember: true,
  });
  return repositories;
}

const idOf = (key: string): string => {
  const record = personaTable()[key];
  if (!record) throw new Error(`unknown persona ${key}`);
  return record.id;
};

afterAll(() => {
  for (const deps of open) deps.signer.dispose();
});

const run = Date.now().toString(36).toUpperCase();
const days = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();

describe('roles against the stack', () => {
  it('u-admin assigns a role, sees it with names, ends it and sees who ended it', async () => {
    const admin = await signIn('u-admin');
    const assigned = await idempotent(() =>
      admin.roles.assignRole({
        userId: idOf('u-s07'),
        role: 'ch_treas',
        scope: { level: 'chapter', chapterIds: [CH1] },
        reason: `Integration test ${run}`,
      }),
    );
    expect(assigned).toMatchObject({ source: 'manual', role: 'ch_treas', endedAt: null });

    const open = await admin.roles.listAssignments({ userId: idOf('u-s07') });
    const row = open.find((a) => a.id === assigned.id);
    expect(row?.member.displayName.en).not.toBe('Member');
    expect(row?.memberChapterId).toBe(CH1);

    const again = idempotent(() =>
      admin.roles.assignRole({
        userId: idOf('u-s07'),
        role: 'ch_treas',
        scope: { level: 'chapter', chapterIds: [CH1] },
        reason: `Integration test ${run}`,
      }),
    );
    await expect(again).rejects.toBeInstanceOf(ConflictError);

    await idempotent(() =>
      admin.roles.removeRole({ assignmentId: assigned.id, reason: `Done with ${run}` }),
    );
    const history = await admin.roles.listAssignments({
      userId: idOf('u-s07'),
      includeEnded: true,
    });
    const ended = history.find((a) => a.id === assigned.id);
    expect(ended).toMatchObject({ endedReason: `Done with ${run}` });
    expect(ended?.endedBy?.id).toBe(idOf('u-admin'));
    expect(ended?.endedBy?.displayName.en).not.toBe('Member');
  });

  it('the last system administrator cannot be removed', async () => {
    const admin = await signIn('u-admin');
    const [own] = await admin.roles.listAssignments({ userId: idOf('u-admin'), role: 'sysadmin' });
    expect(own).toBeDefined();
    const error = await idempotent(() =>
      admin.roles.removeRole({ assignmentId: own!.id, reason: 'Trying to leave' }),
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictError);
    expect(error).toMatchObject({ messageKey: 'dbCore.errors.lastAdmin' });
  });

  it('someone who outranks nobody cannot assign a higher role', async () => {
    const coordinator = await signIn('u-national-officer');
    const error = await idempotent(() =>
      coordinator.roles.assignRole({
        userId: idOf('u-s07'),
        role: 'sysadmin',
        scope: { level: 'system' },
        reason: `Escalation ${run}`,
      }),
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ForbiddenError);
  });

  it('read-only readers see names without a roster, and a plain member sees only their own rows', async () => {
    const coordinator = await signIn('u-national-officer');
    const national = await coordinator.roles.listAssignments();
    expect(national.length).toBeGreaterThan(0);
    for (const row of national) expect(row.member.displayName.en).not.toBe('Member');

    const advisor = await signIn('u-advisor');
    const chapter = await advisor.roles.listAssignments({ chapterId: CH1 });
    expect(chapter.length).toBeGreaterThan(0);
    for (const row of chapter) expect(row.memberChapterId).toBe(CH1);

    const officer = await signIn('u-officer');
    const own = await officer.roles.listAssignments();
    // Row R2: the adapter returns the caller's own rows and nothing else.
    for (const row of own) expect(row.userId).toBe(idOf('u-officer'));

    await expect(
      idempotent(() =>
        officer.roles.assignRole({
          userId: idOf('u-s07'),
          role: 'ch_treas',
          scope: { level: 'chapter', chapterIds: [CH1] },
          reason: `Not allowed ${run}`,
        }),
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe('special assignments against the stack', () => {
  it('u-admin creates one with an approver, lists it as active and revokes it', async () => {
    const admin = await signIn('u-admin');
    const created = await idempotent(() =>
      admin.roles.createSpecialAssignment({
        userId: idOf('u-s05'),
        permission: 'event.create',
        scope: { level: 'chapter', chapterIds: [CH1] },
        startsAt: days(0),
        endsAt: days(20),
        reason: `Charity run ${run}`,
        approverId: idOf('u-advisor'),
      }),
    );
    expect(created).toMatchObject({ permission: 'event.create', approverId: idOf('u-advisor') });

    const listed = await admin.roles.listSpecialAssignments({ userId: idOf('u-s05') });
    const view = listed.find((s) => s.id === created.id);
    expect(view?.state).toBe('active');
    expect(view?.member.displayName.en).not.toBe('Member');

    await idempotent(() => admin.roles.revokeSpecialAssignment(created.id, `Finished ${run}`));
    const open = await admin.roles.listSpecialAssignments({ userId: idOf('u-s05') });
    expect(open.some((s) => s.id === created.id)).toBe(false);
    const all = await admin.roles.listSpecialAssignments({
      userId: idOf('u-s05'),
      includeInactive: true,
    });
    expect(all.find((s) => s.id === created.id)?.state).toBe('revoked');
  });

  it('refuses a duration of more than 180 days and a permission outside the allowlist', async () => {
    const admin = await signIn('u-admin');
    const base = {
      userId: idOf('u-s05'),
      permission: 'event.create' as const,
      scope: { level: 'chapter' as const, chapterIds: [CH1] },
      startsAt: days(0),
      endsAt: days(200),
      reason: `Too long ${run}`,
      approverId: idOf('u-advisor'),
    };
    const long = await idempotent(() => admin.roles.createSpecialAssignment(base)).catch(
      (e: unknown) => e,
    );
    expect(long).toBeInstanceOf(ValidationError);
    expect((long as ValidationError).fieldErrors).toHaveProperty('endsAt');
    await expect(
      idempotent(() =>
        admin.roles.createSpecialAssignment({
          ...base,
          endsAt: days(10),
          permission: 'system.manage',
          scope: { level: 'system' },
        }),
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe('position mappings against the stack', () => {
  const input = (code: string, priority: number): PositionMappingInput => ({
    positionCode: code,
    positionTitle: { en: 'Integration title', bg: 'Заглавие за проверка' },
    role: 'ch_sec',
    scopeLevel: 'chapter',
    priority,
    active: true,
    notes: '',
  });

  it('u-admin creates, edits, previews and deletes a mapping', async () => {
    const admin = await signIn('u-admin');
    const code = `CH_IT_${run}`;
    const created = await idempotent(() => admin.roles.createMapping(input(code, 20)));
    expect((await admin.roles.listMappings()).some((m) => m.id === created.id)).toBe(true);

    await expect(
      idempotent(() => admin.roles.createMapping(input(code, 20))),
    ).rejects.toMatchObject({ messageKey: 'admin.errors.mappingDuplicate' });

    const updated = await idempotent(() => admin.roles.updateMapping(created.id, input(code, 30)));
    expect(updated.priority).toBe(30);

    const preview = await admin.roles.previewMapping(code);
    expect(preview).toMatchObject({ positionCode: code, role: 'ch_sec' });
    expect(preview.matchedMapping?.id).toBe(created.id);

    await idempotent(() => admin.roles.deleteMapping(created.id));
    expect((await admin.roles.listMappings()).some((m) => m.id === created.id)).toBe(false);
  });

  it('lists the imported positions and reapplies one that nobody holds', async () => {
    const admin = await signIn('u-admin');
    const positions = await admin.roles.listImportedPositions();
    expect(positions.map((p) => p.code)).toContain('CH_SECRETARY');
    const result = await idempotent(() => admin.roles.reapplyMappings('CH_SENIOR_DEACON'));
    expect(result).toEqual({ changed: 0 });
  });

  it('the National Secretary cannot map a position, and a plain member is refused', async () => {
    const secretary = await signIn('x-nat-officer');
    await expect(
      idempotent(() => secretary.roles.createMapping(input(`CH_NS_${run}`, 20))),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const member = await signIn('u-member');
    await expect(member.roles.listImportedPositions()).rejects.toBeInstanceOf(ForbiddenError);
    await expect(member.roles.previewMapping('CH_SECRETARY')).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });
});
