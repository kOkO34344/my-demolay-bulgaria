import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  IntegrationStatusSchema,
  RegistryExceptionSchema,
  RegistryImportDetailSchema,
  RegistryJobSchema,
  RegistryResultSchema,
} from '@db/contracts/admin';

import { ConflictError, ForbiddenError } from '@/data/errors';
import { idempotent } from '@/data/requestId';
import type { RegistryRowInput } from '@/domain';

import { createFakeSupabase, fail } from '../testing/fakeClient';
import { contractFixture, NOW_ISO, uuid } from '../testing/fixtures';
import { createSupabaseSyncRepository, STAGE_BATCH_SIZE } from './syncRepository';

afterEach(() => vi.restoreAllMocks());

const IMPORT = uuid(501);
const text = (en: string, bg: string = en) => ({ en, bg });
const counts = { imported: 2, updated: 1, unchanged: 0, deactivated: 0 };

const job = contractFixture(RegistryJobSchema, {
  id: IMPORT,
  filename: 'registry.csv',
  status: 'validated',
  rowCount: 3,
  uploadedBy: { id: uuid(1), displayName: text('Admin'), avatarUrl: null },
  uploadedAt: NOW_ISO,
  appliedAt: null,
  counts,
});
const exception = (n: number, overrides: Record<string, unknown> = {}) =>
  contractFixture(RegistryExceptionSchema, {
    id: uuid(600 + n),
    jobId: IMPORT,
    kind: 'unmapped_position',
    externalRef: `REG-${n}`,
    details: text('No mapping', 'Няма съответствие'),
    status: 'open',
    resolution: null,
    createdAt: `2026-12-2${n}T10:00:00.000Z`,
    ...overrides,
  });
const result = contractFixture(RegistryResultSchema, {
  jobId: IMPORT,
  counts,
  errors: [],
  positionChanges: [],
  roleChanges: [],
});

const row = (n: number): RegistryRowInput => ({
  rowNo: n,
  externalRef: `REG-${n}`,
  demId: `DEM-${n}`,
  firstName: 'Test',
  lastName: 'Person',
  birthDate: '2000-01-01',
  chapterCode: 'CH-01',
  memberType: 'active',
  registryStatus: 'active',
});

describe('reads', () => {
  it('maps the status, the job list and one job with its exceptions', async () => {
    const detail = contractFixture(RegistryImportDetailSchema, {
      job,
      result: null,
      exceptions: [exception(1), exception(2, { status: 'resolved', resolution: null })],
    });
    const fake = createFakeSupabase({
      rpc: {
        registry_status: contractFixture(IntegrationStatusSchema, {
          lastImportAt: NOW_ISO,
          lastImportStatus: 'validated',
          importedMemberCount: 4,
          openExceptionCount: 1,
        }),
        list_registry_imports: [job],
        get_registry_import: detail,
      },
    });
    const repo = createSupabaseSyncRepository(fake.deps);
    expect(await repo.getStatus()).toMatchObject({ importedMemberCount: 4 });
    expect(await repo.listJobs()).toHaveLength(1);
    expect((await repo.getJob(IMPORT)).exceptions).toHaveLength(2);
    expect(fake.rpcCalls('get_registry_import')[0]?.args).toEqual({ p_id: IMPORT });
  });

  it('listExceptions passes the filters to SQL without a job id', async () => {
    const fake = createFakeSupabase({ rpc: { list_registry_exceptions: [exception(1)] } });
    const repo = createSupabaseSyncRepository(fake.deps);
    await repo.listExceptions({ status: 'open', kind: 'all' });
    await repo.listExceptions();
    expect(fake.rpcCalls('list_registry_exceptions').map((c) => c.args)).toEqual([
      { p_status: 'open', p_kind: 'all' },
      { p_status: null, p_kind: null },
    ]);
  });

  it('listExceptions with a job id reads the import and filters it (row R4)', async () => {
    const fake = createFakeSupabase({
      rpc: {
        get_registry_import: contractFixture(RegistryImportDetailSchema, {
          job,
          result: null,
          exceptions: [
            exception(1),
            exception(2, { status: 'ignored' }),
            exception(3, { kind: 'conflict' }),
          ],
        }),
      },
    });
    const items = await createSupabaseSyncRepository(fake.deps).listExceptions({
      jobId: IMPORT,
      status: 'open',
    });
    expect(fake.rpcCalls('list_registry_exceptions')).toHaveLength(0);
    // Newest first.
    expect(items.map((e) => e.externalRef)).toEqual(['REG-3', 'REG-1']);
  });
});

describe('import steps', () => {
  it('createImport returns the id and carries the request id', async () => {
    const fake = createFakeSupabase({ rpc: { registry_import_create: IMPORT } });
    const id = await idempotent(() =>
      createSupabaseSyncRepository(fake.deps).createImport({
        filename: 'registry.csv',
        sha256: 'a'.repeat(64),
        rowCount: 3,
      }),
    );
    expect(id).toBe(IMPORT);
    const [call] = fake.rpcCalls('registry_import_create');
    expect(Object.keys(call?.args ?? {})).toEqual([
      'p_filename',
      'p_sha256',
      'p_row_count',
      'p_request_id',
    ]);
  });

  it('stageRows splits into batches of 500 and sends no request id', async () => {
    const fake = createFakeSupabase({
      rpc: {
        registry_import_stage: (args: Record<string, unknown>) => (args.p_rows as unknown[]).length,
      },
    });
    const rows = Array.from({ length: STAGE_BATCH_SIZE * 2 + 7 }, (_, i) => row(i + 1));
    const staged = await createSupabaseSyncRepository(fake.deps).stageRows(IMPORT, rows);
    expect(staged).toBe(rows.length);
    const calls = fake.rpcCalls('registry_import_stage');
    expect(calls.map((c) => (c.args.p_rows as unknown[]).length)).toEqual([500, 500, 7]);
    for (const call of calls) expect(Object.keys(call.args)).toEqual(['p_import_id', 'p_rows']);
  });

  it('validate returns the plan hash; apply passes it and returns the result', async () => {
    const fake = createFakeSupabase({
      rpc: {
        registry_import_validate: {
          importId: IMPORT,
          planHash: 'f'.repeat(64),
          counts,
          exceptionCount: 1,
        },
        registry_import_apply: result,
      },
    });
    const repo = createSupabaseSyncRepository(fake.deps);
    const plan = await idempotent(() => repo.validateImport(IMPORT));
    expect(plan.planHash).toHaveLength(64);
    const applied = await idempotent(() => repo.applyImport(IMPORT, plan.planHash));
    expect(applied.jobId).toBe(IMPORT);
    expect(fake.rpcCalls('registry_import_apply')[0]?.args).toMatchObject({
      p_import_id: IMPORT,
      p_plan_hash: plan.planHash,
    });
  });

  it('discard resolves void although SQL answers with an object (row R4)', async () => {
    const fake = createFakeSupabase({
      rpc: { registry_import_discard: { id: IMPORT, status: 'discarded' } },
    });
    await expect(
      idempotent(() => createSupabaseSyncRepository(fake.deps).discardImport(IMPORT)),
    ).resolves.toBeUndefined();
  });

  it('apply without system.manage is a forbidden error; a stale plan is a conflict', async () => {
    const denied = createFakeSupabase({
      rpc: {
        registry_import_apply: () =>
          fail({
            code: 'PT403',
            message: 'dbCore.errors.forbidden',
            details: null,
            hint: 'permission_denied',
          }),
      },
    });
    await expect(
      createSupabaseSyncRepository(denied.deps).applyImport(IMPORT, 'x'),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const stale = createFakeSupabase({
      rpc: {
        registry_import_apply: () =>
          fail({ code: 'PT409', message: 'admin.errors.planStale', details: null, hint: null }),
      },
    });
    await expect(
      createSupabaseSyncRepository(stale.deps).applyImport(IMPORT, 'x'),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it('never puts the file contents in an error', async () => {
    const fake = createFakeSupabase({
      rpc: {
        registry_import_stage: () =>
          fail({ code: 'PT422', message: 'dbCore.errors.invalidInput', details: null, hint: null }),
      },
    });
    const error = await createSupabaseSyncRepository(fake.deps)
      .stageRows(IMPORT, [row(1)])
      .catch((e: unknown) => e as Error);
    expect(JSON.stringify(error)).not.toContain('Person');
    expect(String((error as Error).message)).not.toContain('DEM-1');
  });
});

describe('exceptions', () => {
  it('resolve sends nulls for the absent mapping and chapter; ignore sends the note', async () => {
    const fake = createFakeSupabase({
      rpc: {
        resolve_registry_exception: exception(1, { status: 'resolved' }),
        ignore_registry_exception: exception(2, { status: 'ignored' }),
      },
    });
    const repo = createSupabaseSyncRepository(fake.deps);
    await idempotent(() =>
      repo.resolveException(uuid(601), { action: 'manual', note: 'Checked by phone' }),
    );
    await idempotent(() => repo.ignoreException(uuid(602), 'Not relevant'));
    const [resolve] = fake.rpcCalls('resolve_registry_exception');
    expect(Object.keys(resolve?.args ?? {})).toEqual([
      'p_id',
      'p_action',
      'p_note',
      'p_mapping_id',
      'p_chapter_id',
      'p_request_id',
    ]);
    expect(resolve?.args).toMatchObject({ p_mapping_id: null, p_chapter_id: null });
    expect(fake.rpcCalls('ignore_registry_exception')[0]?.args).toMatchObject({
      p_id: uuid(602),
      p_note: 'Not relevant',
    });
  });
});
