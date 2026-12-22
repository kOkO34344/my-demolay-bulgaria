import { describe, expect, it } from 'vitest';

import {
  ImportedPositionSchema,
  MappingPreviewSchema,
  PositionRoleMappingSchema,
  RoleAssignmentSchema,
  SpecialAssignmentSchema,
} from '@db/contracts/admin';

import { ConflictError, ForbiddenError, NotFoundError } from '@/data/errors';
import { idempotent } from '@/data/requestId';
import { clock, setClock } from '@/lib/clock';

import { createFakeSupabase, fail } from '../testing/fakeClient';
import { contractFixture, NOW_ISO, uuid } from '../testing/fixtures';
import { createSupabaseRoleRepository } from './roleRepository';

/** Any request id (a fresh UUID per user action). */
const ANY_ID = expect.any(String) as string;

const MEMBER = uuid(11);
const ADMIN = uuid(12);
const CHAPTER = uuid(100);

const roleRow = (over: Record<string, unknown> = {}) => ({
  id: uuid(500),
  user_id: MEMBER,
  role: 'ch_sec',
  scope_level: 'chapter',
  chapter_ids: [CHAPTER],
  source: 'manual',
  mapping_id: null,
  assigned_by: ADMIN,
  started_at: '2026-12-01T10:00:00+00:00',
  reason: 'Elected',
  ended_at: null,
  ended_by: null,
  ended_reason: null,
  member_chapter_id: CHAPTER,
  ...over,
});

const specialRow = (over: Record<string, unknown> = {}) => ({
  id: uuid(600),
  user_id: MEMBER,
  permission: 'event.create',
  scope_level: 'chapter',
  chapter_ids: [CHAPTER],
  starts_at: '2026-12-20T00:00:00+00:00',
  ends_at: '2027-01-20T00:00:00+00:00',
  reason: 'Camp',
  assigned_by: ADMIN,
  created_at: '2026-12-19T10:00:00+00:00',
  revoked_at: null,
  revoked_by: null,
  revoked_reason: null,
  member_chapter_id: CHAPTER,
  ...over,
});

const names = (query: { filters: Array<{ column: string; value: unknown }> }) => {
  const ids = (query.filters.find((f) => f.column === 'user_id')?.value ?? []) as string[];
  // Only the member is readable: the admin falls back to the neutral label.
  return ids
    .filter((id) => id === MEMBER)
    .map((id) => ({
      user_id: id,
      display_name_en: 'Ivan Petrov',
      display_name_bg: 'Иван Петров',
      avatar_path: `${id}/a.jpg`,
      chapter_id: CHAPTER,
    }));
};

describe('role assignments', () => {
  it('reads open rows of one chapter and role, newest first, with names and signed avatars', async () => {
    const fake = createFakeSupabase({
      tables: { role_assignments_v: [roleRow()], members: names },
    });
    const views = await createSupabaseRoleRepository(fake.deps).listAssignments({
      chapterId: CHAPTER,
      role: 'ch_sec',
      userId: MEMBER,
    });
    const read = fake.calls.find((c) => c.kind === 'from' && c.table === 'role_assignments_v');
    expect(read).toMatchObject({
      query: {
        filters: [
          { op: 'eq', column: 'member_chapter_id', value: CHAPTER },
          { op: 'eq', column: 'role', value: 'ch_sec' },
          { op: 'eq', column: 'user_id', value: MEMBER },
          { op: 'is', column: 'ended_at', value: null },
        ],
        order: [
          { column: 'started_at', ascending: false },
          { column: 'id', ascending: false },
        ],
      },
    });
    // One query for all the people of the page.
    expect(fake.calls.filter((c) => c.kind === 'from' && c.table === 'members')).toHaveLength(1);
    expect(views[0]).toMatchObject({
      role: 'ch_sec',
      scope: { level: 'chapter', chapterIds: [CHAPTER] },
      assignedAt: '2026-12-01T10:00:00.000Z',
      member: { id: MEMBER, displayName: { en: 'Ivan Petrov' } },
      endedBy: null,
    });
    expect(views[0]?.member.avatarUrl).toMatch(/^https:\/\/fake\.test\//);
  });

  it('shows ended rows with who ended them, and a neutral name for an unreadable person', async () => {
    const fake = createFakeSupabase({
      tables: {
        role_assignments_v: [
          roleRow({ ended_at: '2026-12-10T10:00:00+00:00', ended_by: ADMIN, ended_reason: 'Left' }),
        ],
        members: names,
      },
    });
    const [view] = await createSupabaseRoleRepository(fake.deps).listAssignments({
      includeEnded: true,
    });
    const read = fake.calls.find((c) => c.kind === 'from' && c.table === 'role_assignments_v');
    expect(read).toMatchObject({ query: { filters: [] } });
    expect(view).toMatchObject({
      endedReason: 'Left',
      endedBy: { id: ADMIN, displayName: { en: 'Member', bg: 'Член' }, avatarUrl: null },
    });
  });

  it('assigns and ends roles with the request id and SQL argument names', async () => {
    const assigned = contractFixture(RoleAssignmentSchema, {
      id: uuid(500),
      userId: MEMBER,
      role: 'ch_sec',
      scope: { level: 'chapter', chapterIds: [CHAPTER] },
      source: 'manual',
      mappingId: null,
      assignedBy: ADMIN,
      assignedAt: NOW_ISO,
      reason: 'Elected',
      endedAt: null,
    });
    const fake = createFakeSupabase({ rpc: { assign_role: assigned, end_role: assigned } });
    const repo = createSupabaseRoleRepository(fake.deps);
    await idempotent(() =>
      repo.assignRole({
        userId: MEMBER,
        role: 'ch_sec',
        scope: { level: 'chapter', chapterIds: [CHAPTER] },
        reason: 'Elected',
      }),
    );
    await idempotent(() => repo.removeRole({ assignmentId: uuid(500), reason: 'Left' }));
    expect(fake.rpcCalls('assign_role')[0]?.args).toMatchObject({
      p_user_id: MEMBER,
      p_role: 'ch_sec',
      p_scope: { level: 'chapter', chapterIds: [CHAPTER] },
      p_reason: 'Elected',
      p_request_id: ANY_ID,
    });
    expect(fake.rpcCalls('end_role')[0]?.args).toMatchObject({
      p_assignment_id: uuid(500),
      p_reason: 'Left',
      p_request_id: ANY_ID,
    });
  });

  it('maps SQL refusals to typed errors and rejects a malformed id before SQL', async () => {
    const fake = createFakeSupabase({
      rpc: {
        assign_role: fail({
          code: 'PT403',
          message: 'dbCore.errors.forbidden',
          details: null,
          hint: 'role_escalation',
        }),
        end_role: fail({
          code: 'PT409',
          message: 'dbCore.errors.lastAdmin',
          details: null,
          hint: null,
        }),
      },
    });
    const repo = createSupabaseRoleRepository(fake.deps);
    await expect(
      repo.assignRole({
        userId: MEMBER,
        role: 'sysadmin',
        scope: { level: 'system' },
        reason: 'x',
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(repo.removeRole({ assignmentId: uuid(500), reason: 'x' })).rejects.toBeInstanceOf(
      ConflictError,
    );
    await expect(repo.removeRole({ assignmentId: 'nope', reason: 'x' })).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it('returns the role definitions without calling SQL', async () => {
    const fake = createFakeSupabase();
    const definitions = await createSupabaseRoleRepository(fake.deps).listRoleDefinitions();
    expect(definitions.length).toBeGreaterThan(5);
    expect(fake.calls).toHaveLength(0);
  });
});

describe('special assignments', () => {
  it('derives scheduled, active, expired and revoked from the clock', async () => {
    setClock(new Date('2026-12-25T00:00:00Z'));
    const fake = createFakeSupabase({
      tables: {
        special_assignments_v: [
          specialRow(),
          specialRow({
            id: uuid(601),
            starts_at: '2027-02-01T00:00:00+00:00',
            ends_at: '2027-03-01T00:00:00+00:00',
          }),
          specialRow({
            id: uuid(602),
            starts_at: '2026-11-01T00:00:00+00:00',
            ends_at: '2026-12-01T00:00:00+00:00',
          }),
          specialRow({
            id: uuid(603),
            revoked_at: '2026-12-22T00:00:00+00:00',
            revoked_by: ADMIN,
            revoked_reason: 'No',
          }),
        ],
        members: names,
      },
    });
    const repo = createSupabaseRoleRepository(fake.deps);
    const open = await repo.listSpecialAssignments();
    expect(open.map((v) => v.state)).toEqual(['active', 'scheduled']);
    const all = await repo.listSpecialAssignments({ includeInactive: true });
    expect(all.map((v) => v.state)).toEqual(['active', 'scheduled', 'expired', 'revoked']);
    // SQL keeps only the creator: it stands in for the approver (decision 31).
    expect(all[0]).toMatchObject({
      approverId: ADMIN,
      member: { displayName: { en: 'Ivan Petrov' } },
    });
    expect(clock.now().getUTCFullYear()).toBe(2026);
  });

  it('creates and revokes with the request id', async () => {
    const special = contractFixture(SpecialAssignmentSchema, {
      id: uuid(600),
      userId: MEMBER,
      permission: 'event.create',
      scope: { level: 'chapter', chapterIds: [CHAPTER] },
      startsAt: NOW_ISO,
      endsAt: '2027-01-20T00:00:00.000Z',
      reason: 'Camp',
      approverId: null,
      createdBy: ADMIN,
      createdAt: NOW_ISO,
      revokedAt: null,
      revokedBy: null,
      revokeReason: null,
    });
    const fake = createFakeSupabase({
      rpc: { create_special_assignment: special, revoke_special_assignment: special },
    });
    const repo = createSupabaseRoleRepository(fake.deps);
    const created = await idempotent(() =>
      repo.createSpecialAssignment({
        userId: MEMBER,
        permission: 'event.create',
        scope: { level: 'chapter', chapterIds: [CHAPTER] },
        startsAt: NOW_ISO,
        endsAt: '2027-01-20T00:00:00.000Z',
        reason: 'Camp',
        approverId: ADMIN,
      }),
    );
    await idempotent(() => repo.revokeSpecialAssignment(uuid(600), 'Done'));
    expect(created.approverId).toBe('');
    expect(fake.rpcCalls('create_special_assignment')[0]?.args).toMatchObject({
      p_user_id: MEMBER,
      p_permission: 'event.create',
      p_approver_id: ADMIN,
      p_request_id: ANY_ID,
    });
    expect(fake.rpcCalls('revoke_special_assignment')[0]?.args).toMatchObject({
      p_id: uuid(600),
      p_reason: 'Done',
      p_request_id: ANY_ID,
    });
  });
});

describe('position mappings', () => {
  const mapping = contractFixture(PositionRoleMappingSchema, {
    id: uuid(700),
    positionCode: 'CH_SECRETARY',
    positionTitle: { en: 'Secretary', bg: 'Секретар' },
    role: 'ch_sec',
    scopeLevel: 'chapter',
    priority: 50,
    active: true,
    notes: '',
    updatedAt: NOW_ISO,
    updatedBy: ADMIN,
  });
  const input = {
    positionCode: 'CH_SECRETARY',
    positionTitle: { en: 'Secretary', bg: 'Секретар' },
    role: 'ch_sec' as const,
    scopeLevel: 'chapter' as const,
    priority: 50,
    active: true,
    notes: '',
  };

  it('lists by priority then code and maps the view columns', async () => {
    const fake = createFakeSupabase({
      tables: {
        position_role_mappings_v: [
          {
            id: uuid(700),
            position_code: 'CH_SECRETARY',
            position_title_en: 'Secretary',
            position_title_bg: 'Секретар',
            role: 'ch_sec',
            scope_level: 'chapter',
            priority: 50,
            active: true,
            notes: null,
            created_at: NOW_ISO,
            updated_at: '2026-12-21T10:00:00+00:00',
            updated_by: ADMIN,
          },
        ],
      },
    });
    const [item] = await createSupabaseRoleRepository(fake.deps).listMappings();
    expect(item).toEqual(mapping);
    expect(fake.calls.find((c) => c.kind === 'from')).toMatchObject({
      query: {
        order: [
          { column: 'priority', ascending: false },
          { column: 'position_code', ascending: true },
        ],
      },
    });
  });

  it('writes mappings with the request id; delete resolves void', async () => {
    const fake = createFakeSupabase({
      rpc: {
        create_position_mapping: mapping,
        update_position_mapping: mapping,
        delete_position_mapping: { id: uuid(700) },
      },
    });
    const repo = createSupabaseRoleRepository(fake.deps);
    await idempotent(() => repo.createMapping(input));
    await idempotent(() => repo.updateMapping(uuid(700), input));
    expect(await idempotent(() => repo.deleteMapping(uuid(700)))).toBeUndefined();
    expect(fake.rpcCalls('create_position_mapping')[0]?.args).toMatchObject({
      p_input: input,
      p_request_id: ANY_ID,
    });
    expect(fake.rpcCalls('update_position_mapping')[0]?.args).toMatchObject({ p_id: uuid(700) });
    expect(fake.rpcCalls('delete_position_mapping')[0]?.args).toMatchObject({
      p_id: uuid(700),
      p_request_id: ANY_ID,
    });
  });

  it('previews, lists imported positions and reapplies', async () => {
    const preview = contractFixture(MappingPreviewSchema, {
      positionCode: 'CH_SECRETARY',
      matchedMapping: mapping,
      role: 'ch_sec',
      scopeLevel: 'chapter',
      exampleScope: { level: 'chapter', chapterIds: [CHAPTER] },
      affectedMemberCount: 2,
    });
    const position = contractFixture(ImportedPositionSchema, {
      code: 'CH_SECRETARY',
      title: { en: 'Secretary', bg: 'Секретар' },
      level: 'chapter',
      memberCount: 2,
      mappingId: uuid(700),
    });
    const fake = createFakeSupabase({
      rpc: {
        preview_position_mapping: preview,
        list_imported_positions: [position],
        reapply_position_mappings: { changed: 3 },
      },
    });
    const repo = createSupabaseRoleRepository(fake.deps);
    expect(await repo.previewMapping('CH_SECRETARY')).toEqual(preview);
    expect(fake.rpcCalls('preview_position_mapping')[0]?.args).toEqual({
      p_position_code: 'CH_SECRETARY',
    });
    expect(await repo.listImportedPositions()).toEqual([position]);
    expect(await idempotent(() => repo.reapplyMappings())).toEqual({ changed: 3 });
    await idempotent(() => repo.reapplyMappings('CH_SECRETARY'));
    const [all, one] = fake.rpcCalls('reapply_position_mappings');
    expect(all?.args).not.toHaveProperty('p_position_code');
    expect(one?.args).toMatchObject({ p_position_code: 'CH_SECRETARY' });
  });
});
