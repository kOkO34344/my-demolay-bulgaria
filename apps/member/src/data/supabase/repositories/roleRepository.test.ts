import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  ImportedPositionSchema,
  MappingPreviewSchema,
  PositionRoleMappingSchema,
  RoleAssignmentSchema,
  SpecialAssignmentSchema,
} from '@db/contracts/admin';

import { ConflictError, ForbiddenError, NotFoundError } from '@/data/errors';
import { idempotent } from '@/data/requestId';
import { resetClock, setClock } from '@/lib/clock';

import { createFakeSupabase, fail } from '../testing/fakeClient';
import { contractFixture, NOW_ISO, uuid } from '../testing/fixtures';
import { createSupabaseRoleRepository } from './roleRepository';

afterEach(() => {
  vi.restoreAllMocks();
  resetClock();
});

const MEMBER = uuid(11);
const OTHER = uuid(12);
const ENDER = uuid(13);
const CHAPTER = uuid(100);
const text = (en: string, bg: string = en) => ({ en, bg });

const roleRow = (overrides: Record<string, unknown> = {}) => ({
  id: uuid(201),
  user_id: MEMBER,
  role: 'ch_sec',
  scope_level: 'chapter',
  chapter_ids: [CHAPTER],
  member_chapter_id: CHAPTER,
  source: 'manual',
  mapping_id: null,
  assigned_by: OTHER,
  reason: 'Term',
  started_at: '2026-12-01T10:00:00+00:00',
  ended_at: null,
  ended_by: null,
  ended_reason: null,
  created_at: '2026-12-01T10:00:00+00:00',
  ...overrides,
});

const specialRow = (overrides: Record<string, unknown> = {}) => ({
  id: uuid(301),
  user_id: MEMBER,
  permission: 'event.create',
  scope_level: 'chapter',
  chapter_ids: [CHAPTER],
  member_chapter_id: CHAPTER,
  starts_at: '2026-12-01T00:00:00+00:00',
  ends_at: '2027-01-30T00:00:00+00:00',
  assigned_by: OTHER,
  reason: 'Charity run',
  revoked_at: null,
  revoked_by: null,
  revoked_reason: null,
  created_at: '2026-12-01T00:00:00+00:00',
  ...overrides,
});

const memberRow = (userId: string, en: string, avatar: string | null = null) => ({
  user_id: userId,
  display_name_en: en,
  display_name_bg: `${en} BG`,
  avatar_path: avatar,
  chapter_id: CHAPTER,
});

const assignmentDto = contractFixture(RoleAssignmentSchema, {
  id: uuid(201),
  userId: MEMBER,
  role: 'ch_sec',
  scope: { level: 'chapter', chapterIds: [CHAPTER] },
  source: 'manual',
  mappingId: null,
  assignedBy: OTHER,
  assignedAt: NOW_ISO,
  reason: 'Term',
  endedAt: null,
});
const specialDto = contractFixture(SpecialAssignmentSchema, {
  id: uuid(301),
  userId: MEMBER,
  permission: 'event.create',
  scope: { level: 'chapter', chapterIds: [CHAPTER] },
  startsAt: NOW_ISO,
  endsAt: '2027-01-20T10:00:00.000Z',
  reason: 'Charity run',
  approverId: uuid(14),
  createdBy: OTHER,
  createdAt: NOW_ISO,
  revokedAt: null,
  revokedBy: null,
  revokeReason: null,
});
const mappingDto = contractFixture(PositionRoleMappingSchema, {
  id: uuid(401),
  positionCode: 'CH_SEC',
  positionTitle: text('Secretary', 'Секретар'),
  role: 'ch_sec',
  scopeLevel: 'chapter',
  priority: 10,
  active: true,
  notes: '',
  updatedAt: NOW_ISO,
  updatedBy: OTHER,
});

describe('listAssignments', () => {
  it('reads the view with the filters, newest first, and joins names in one members query', async () => {
    const fake = createFakeSupabase({
      tables: {
        role_assignments_v: [
          roleRow(),
          roleRow({
            id: uuid(202),
            user_id: OTHER,
            ended_at: '2026-12-10T10:00:00+00:00',
            ended_by: ENDER,
            ended_reason: 'Rotation',
          }),
        ],
        members: [memberRow(MEMBER, 'Ivan', 'avatars/a.png'), memberRow(OTHER, 'Petar')],
      },
    });
    const repo = createSupabaseRoleRepository(fake.deps);
    const views = await repo.listAssignments({
      chapterId: CHAPTER,
      role: 'ch_sec',
      userId: undefined,
      includeEnded: true,
    });
    const query = fake.calls.find((c) => c.kind === 'from' && c.table === 'role_assignments_v');
    expect(query?.kind === 'from' && query.query.filters).toEqual([
      { op: 'eq', column: 'member_chapter_id', value: CHAPTER },
      { op: 'eq', column: 'role', value: 'ch_sec' },
    ]);
    expect(query?.kind === 'from' && query.query.order).toEqual([
      { column: 'started_at', ascending: false },
      { column: 'id', ascending: true },
    ]);
    const memberQueries = fake.calls.filter((c) => c.kind === 'from' && c.table === 'members');
    expect(memberQueries).toHaveLength(1);
    expect(memberQueries[0]?.kind === 'from' && memberQueries[0].query.filters).toEqual([
      {
        op: 'in',
        column: 'user_id',
        value: expect.arrayContaining([MEMBER, OTHER, ENDER]) as unknown,
      },
    ]);
    expect(views).toHaveLength(2);
    expect(views[0]).toMatchObject({
      member: { id: MEMBER, displayName: { en: 'Ivan', bg: 'Ivan BG' } },
      memberChapterId: CHAPTER,
      endedBy: null,
      endedReason: null,
      scope: { level: 'chapter', chapterIds: [CHAPTER] },
    });
    expect(views[0]?.member.avatarUrl).toMatch(/^https:\/\/fake\.test\//);
    // Nobody can read the ender: a neutral label, never a raw id.
    expect(views[1]).toMatchObject({
      endedAt: expect.any(String) as unknown,
      endedReason: 'Rotation',
      endedBy: { id: ENDER, displayName: { en: 'Member' }, avatarUrl: null },
    });
  });

  it('asks for open rows only unless ended ones are wanted, and skips the name query when empty', async () => {
    const fake = createFakeSupabase({ tables: { role_assignments_v: [], members: [] } });
    await createSupabaseRoleRepository(fake.deps).listAssignments({ role: 'all', userId: MEMBER });
    const query = fake.calls.find((c) => c.kind === 'from');
    expect(query?.kind === 'from' && query.query.filters).toEqual([
      { op: 'eq', column: 'user_id', value: MEMBER },
      { op: 'is', column: 'ended_at', value: null },
    ]);
    expect(fake.calls.filter((c) => c.kind === 'from')).toHaveLength(1);
  });

  it('uses the neutral name when the member row is not readable', async () => {
    const fake = createFakeSupabase({
      tables: { role_assignments_v: [roleRow()], members: [] },
    });
    const [view] = await createSupabaseRoleRepository(fake.deps).listAssignments();
    expect(view?.member).toEqual({
      id: MEMBER,
      displayName: { en: 'Member', bg: 'Член' },
      avatarUrl: null,
    });
  });
});

describe('role writes', () => {
  it('assignRole sends the p_ arguments and the request id last', async () => {
    const fake = createFakeSupabase({ rpc: { assign_role: assignmentDto } });
    const repo = createSupabaseRoleRepository(fake.deps);
    const scope = { level: 'chapter' as const, chapterIds: [CHAPTER] };
    const result = await idempotent(() =>
      repo.assignRole({ userId: MEMBER, role: 'ch_sec', scope, reason: 'Term' }),
    );
    const [call] = fake.rpcCalls('assign_role');
    expect(Object.keys(call?.args ?? {})).toEqual([
      'p_user_id',
      'p_role',
      'p_scope',
      'p_reason',
      'p_request_id',
    ]);
    expect(call?.args.p_request_id).toEqual(expect.any(String));
    expect(result).toMatchObject({ id: uuid(201), source: 'manual' });
  });

  it('removeRole maps the last-administrator conflict and role escalation', async () => {
    const fake = createFakeSupabase({
      rpc: {
        end_role: () =>
          fail({ code: 'PT409', message: 'dbCore.errors.lastAdmin', details: null, hint: null }),
      },
    });
    const repo = createSupabaseRoleRepository(fake.deps);
    const error = await idempotent(() =>
      repo.removeRole({ assignmentId: uuid(201), reason: 'Leaving the post' }),
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictError);
    expect(error).toMatchObject({ messageKey: 'dbCore.errors.lastAdmin' });

    const escalation = createFakeSupabase({
      rpc: {
        assign_role: () =>
          fail({
            code: 'PT403',
            message: 'dbCore.errors.forbidden',
            details: null,
            hint: 'role_escalation',
          }),
      },
    });
    await expect(
      createSupabaseRoleRepository(escalation.deps).assignRole({
        userId: MEMBER,
        role: 'sysadmin',
        scope: { level: 'system' },
        reason: 'Because',
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('refuses a malformed id before any call', async () => {
    const fake = createFakeSupabase();
    const repo = createSupabaseRoleRepository(fake.deps);
    await expect(
      repo.removeRole({ assignmentId: 'ra-1', reason: 'x'.repeat(10) }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(repo.revokeSpecialAssignment('nope', 'reason here')).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(fake.calls).toHaveLength(0);
  });
});

describe('special assignments', () => {
  it('derives the state from the clock and hides inactive rows by default', async () => {
    setClock(new Date('2026-12-21T10:00:00.000Z'));
    const rows = [
      specialRow(),
      specialRow({
        id: uuid(302),
        starts_at: '2027-02-01T00:00:00+00:00',
        ends_at: '2027-03-01T00:00:00+00:00',
      }),
      specialRow({ id: uuid(303), ends_at: '2026-12-10T00:00:00+00:00' }),
      specialRow({ id: uuid(304), revoked_at: '2026-12-05T00:00:00+00:00', revoked_by: OTHER }),
    ];
    const fake = createFakeSupabase({
      tables: { special_assignments_v: rows, members: [memberRow(MEMBER, 'Ivan')] },
    });
    const repo = createSupabaseRoleRepository(fake.deps);
    const open = await repo.listSpecialAssignments();
    expect(open.map((v) => [v.id, v.state])).toEqual([
      [uuid(301), 'active'],
      [uuid(302), 'scheduled'],
    ]);
    const all = await repo.listSpecialAssignments({ includeInactive: true });
    expect(all.map((v) => v.state)).toEqual(['active', 'scheduled', 'expired', 'revoked']);
    expect(all[0]).toMatchObject({ approverId: '', member: { displayName: { en: 'Ivan' } } });
  });

  it('createSpecialAssignment sends ISO times and the approver, and keeps the approver of the result', async () => {
    const fake = createFakeSupabase({ rpc: { create_special_assignment: specialDto } });
    const repo = createSupabaseRoleRepository(fake.deps);
    const result = await idempotent(() =>
      repo.createSpecialAssignment({
        userId: MEMBER,
        permission: 'event.create',
        scope: { level: 'chapter', chapterIds: [CHAPTER] },
        startsAt: '2026-12-21T10:00:00Z',
        endsAt: '2027-01-20T10:00:00Z',
        reason: 'Charity run',
        approverId: uuid(14),
      }),
    );
    const [call] = fake.rpcCalls('create_special_assignment');
    expect(Object.keys(call?.args ?? {})).toEqual([
      'p_user_id',
      'p_permission',
      'p_scope',
      'p_starts_at',
      'p_ends_at',
      'p_reason',
      'p_approver_id',
      'p_request_id',
    ]);
    expect(call?.args.p_starts_at).toBe('2026-12-21T10:00:00.000Z');
    expect(result.approverId).toBe(uuid(14));
  });

  it('maps an invalid duration to a field error', async () => {
    const fake = createFakeSupabase({
      rpc: {
        create_special_assignment: () =>
          fail({
            code: 'PT422',
            message: 'dbCore.errors.invalidDuration',
            details: JSON.stringify({ endsAt: 'invalid' }),
            hint: null,
          }),
      },
    });
    await expect(
      createSupabaseRoleRepository(fake.deps).createSpecialAssignment({
        userId: MEMBER,
        permission: 'event.create',
        scope: { level: 'chapter', chapterIds: [CHAPTER] },
        startsAt: NOW_ISO,
        endsAt: NOW_ISO,
        reason: 'Charity run',
        approverId: uuid(14),
      }),
    ).rejects.toMatchObject({ name: expect.stringMatching(/Validation/) as unknown });
  });

  it('revokeSpecialAssignment passes the id and the reason', async () => {
    const fake = createFakeSupabase({ rpc: { revoke_special_assignment: specialDto } });
    await idempotent(() =>
      createSupabaseRoleRepository(fake.deps).revokeSpecialAssignment(
        uuid(301),
        'No longer needed',
      ),
    );
    expect(fake.rpcCalls('revoke_special_assignment')[0]?.args).toMatchObject({
      p_id: uuid(301),
      p_reason: 'No longer needed',
    });
  });
});

describe('mappings', () => {
  it('lists the view by priority then code', async () => {
    const fake = createFakeSupabase({
      tables: {
        position_role_mappings_v: [
          {
            id: uuid(401),
            position_code: 'CH_SEC',
            position_title_en: 'Secretary',
            position_title_bg: 'Секретар',
            role: 'ch_sec',
            scope_level: 'chapter',
            priority: 10,
            active: true,
            notes: null,
            updated_at: '2026-12-01T10:00:00+00:00',
            updated_by: null,
            created_at: '2026-12-01T10:00:00+00:00',
          },
        ],
      },
    });
    const [mapping] = await createSupabaseRoleRepository(fake.deps).listMappings();
    const query = fake.calls.find((c) => c.kind === 'from');
    expect(query?.kind === 'from' && query.query.order).toEqual([
      { column: 'priority', ascending: false },
      { column: 'position_code', ascending: true },
    ]);
    expect(mapping).toMatchObject({
      positionCode: 'CH_SEC',
      positionTitle: text('Secretary', 'Секретар'),
      notes: '',
      updatedAt: '2026-12-01T10:00:00.000Z',
    });
  });

  it('create, update and delete send the input and a request id; delete resolves void', async () => {
    const fake = createFakeSupabase({
      rpc: {
        create_position_mapping: mappingDto,
        update_position_mapping: mappingDto,
        delete_position_mapping: { id: uuid(401) },
      },
    });
    const repo = createSupabaseRoleRepository(fake.deps);
    const input = {
      positionCode: 'CH_SEC',
      positionTitle: text('Secretary', 'Секретар'),
      role: 'ch_sec' as const,
      scopeLevel: 'chapter' as const,
      priority: 10,
      active: true,
      notes: '',
    };
    await idempotent(() => repo.createMapping(input));
    await idempotent(() => repo.updateMapping(uuid(401), input));
    await expect(idempotent(() => repo.deleteMapping(uuid(401)))).resolves.toBeUndefined();
    expect(fake.rpcCalls('create_position_mapping')[0]?.args).toMatchObject({ p_input: input });
    expect(fake.rpcCalls('update_position_mapping')[0]?.args).toMatchObject({
      p_id: uuid(401),
      p_input: input,
    });
    for (const call of fake.rpcCalls()) expect(call.args.p_request_id).toEqual(expect.any(String));
  });

  it('previews, lists imported positions and reapplies', async () => {
    const fake = createFakeSupabase({
      rpc: {
        preview_position_mapping: contractFixture(MappingPreviewSchema, {
          positionCode: 'CH_SEC',
          matchedMapping: mappingDto,
          role: 'ch_sec',
          scopeLevel: 'chapter',
          exampleScope: { level: 'chapter', chapterIds: [CHAPTER] },
          affectedMemberCount: 2,
        }),
        list_imported_positions: [
          contractFixture(ImportedPositionSchema, {
            code: 'CH_SEC',
            title: text('Secretary', 'Секретар'),
            level: 'chapter',
            memberCount: 2,
            mappingId: uuid(401),
          }),
        ],
        reapply_position_mappings: { changed: 3 },
      },
    });
    const repo = createSupabaseRoleRepository(fake.deps);
    expect(await repo.previewMapping('CH_SEC')).toMatchObject({
      affectedMemberCount: 2,
      matchedMapping: { positionCode: 'CH_SEC' },
    });
    expect(await repo.listImportedPositions()).toEqual([
      expect.objectContaining({ code: 'CH_SEC', memberCount: 2 }),
    ]);
    expect(await idempotent(() => repo.reapplyMappings())).toEqual({ changed: 3 });
    expect(fake.rpcCalls('reapply_position_mappings')[0]?.args.p_position_code).toBeNull();
  });

  it('serves the role definitions from the local catalogue without a call', async () => {
    const fake = createFakeSupabase();
    const definitions = await createSupabaseRoleRepository(fake.deps).listRoleDefinitions();
    expect(definitions.length).toBeGreaterThan(5);
    expect(fake.calls).toHaveLength(0);
  });
});
