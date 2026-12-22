import { describe, expect, it } from 'vitest';

import {
  IntegrationStatusSchema,
  RegistryExceptionSchema,
  RegistryImportDetailSchema,
  RegistryResultSchema,
} from '@db/contracts/admin';

import { ForbiddenError, NotFoundError } from '@/data/errors';
import type { RegistryRowInput } from '@/domain';
import { idempotent } from '@/data/requestId';

import { createFakeSupabase, fail } from '../testing/fakeClient';
import { contractFixture, NOW_ISO, uuid } from '../testing/fixtures';
import { createSupabaseSyncRepository } from './syncRepository';

/** Any request id (a fresh UUID per user action). */
const ANY_ID = expect.any(String) as string;

const IMPORT = uuid(300);
const counts = { imported: 1, updated: 0, unchanged: 0, deactivated: 0 };

const job = (status = 'applied') => ({
  id: IMPORT,
  filename: 'registry.csv',
  status,
  rowCount: 2,
  uploadedBy: { id: uuid(12), displayName: { en: 'Admin', bg: 'Админ' }, avatarUrl: null },
  uploadedAt: NOW_ISO,
  appliedAt: null,
  counts,
});

const exception = (n: number, over: Record<string, unknown> = {}) => ({
  id: uuid(400 + n),
  jobId: IMPORT,
  kind: 'unmapped_position',
  externalRef: `R-${n}`,
  details: { en: 'Unmapped', bg: 'Без съответствие' },
  status: 'open',
  resolution: null,
  createdAt: NOW_ISO,
  ...over,
});

const row = (rowNo: number): RegistryRowInput => ({
  rowNo,
  externalRef: `R-${rowNo}`,
  demId: `DEM-${rowNo}`,
  firstName: 'Ana',
  lastName: 'Petrova',
  birthDate: '2010-01-01',
  chapterCode: 'CH-01',
  memberType: 'active',
  registryStatus: 'active',
});

describe('registry import', () => {
  it('creates an import with the request id and returns the id', async () => {
    const fake = createFakeSupabase({ rpc: { registry_import_create: IMPORT } });
    const id = await idempotent(() =>
      createSupabaseSyncRepository(fake.deps).createImport({
        filename: 'registry.csv',
        sha256: 'a'.repeat(64),
        rowCount: 2,
      }),
    );
    expect(id).toBe(IMPORT);
    expect(fake.rpcCalls('registry_import_create')[0]?.args).toMatchObject({
      p_filename: 'registry.csv',
      p_sha256: 'a'.repeat(64),
      p_row_count: 2,
      p_request_id: ANY_ID,
    });
  });

  it('stages rows in batches of 500 and sends no request id', async () => {
    const fake = createFakeSupabase({
      rpc: {
        registry_import_stage: (args: Record<string, unknown>) => (args.p_rows as unknown[]).length,
      },
    });
    const rows = Array.from({ length: 1200 }, (_, i) => row(i + 1));
    const staged = await createSupabaseSyncRepository(fake.deps).stageRows(IMPORT, rows);
    expect(staged).toBe(1200);
    const calls = fake.rpcCalls('registry_import_stage');
    expect(calls.map((c) => (c.args.p_rows as unknown[]).length)).toEqual([500, 500, 200]);
    for (const call of calls) expect(call.args).not.toHaveProperty('p_request_id');
  });

  it('validates, applies with the plan hash, and discards to void', async () => {
    const result = contractFixture(RegistryResultSchema, {
      jobId: IMPORT,
      counts,
      errors: [],
      positionChanges: [],
      roleChanges: [],
    });
    const fake = createFakeSupabase({
      rpc: {
        registry_import_validate: {
          importId: IMPORT,
          planHash: 'h'.repeat(8),
          counts,
          exceptionCount: 1,
        },
        registry_import_apply: result,
        registry_import_discard: { id: IMPORT, status: 'discarded' },
      },
    });
    const repo = createSupabaseSyncRepository(fake.deps);
    expect((await idempotent(() => repo.validateImport(IMPORT))).planHash).toBe('hhhhhhhh');
    expect(await idempotent(() => repo.applyImport(IMPORT, 'hhhhhhhh'))).toEqual(result);
    expect(await idempotent(() => repo.discardImport(IMPORT))).toBeUndefined();
    expect(fake.rpcCalls('registry_import_apply')[0]?.args).toMatchObject({
      p_import_id: IMPORT,
      p_plan_hash: 'hhhhhhhh',
      p_request_id: ANY_ID,
    });
    expect(fake.rpcCalls('registry_import_validate')[0]?.args).toHaveProperty('p_request_id');
    expect(fake.rpcCalls('registry_import_discard')[0]?.args).toHaveProperty('p_request_id');
  });

  it('the apply gate is the PT403 of SQL', async () => {
    const fake = createFakeSupabase({
      rpc: {
        registry_import_apply: fail({
          code: 'PT403',
          message: 'dbCore.errors.forbidden',
          details: null,
          hint: 'permission_denied',
        }),
      },
    });
    await expect(
      createSupabaseSyncRepository(fake.deps).applyImport(IMPORT, 'h'),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('reads the status, the jobs and one job with its exceptions', async () => {
    const status = contractFixture(IntegrationStatusSchema, {
      lastImportAt: NOW_ISO,
      lastImportStatus: 'applied',
      importedMemberCount: 4,
      openExceptionCount: 1,
    });
    const detail = contractFixture(RegistryImportDetailSchema, {
      job: job(),
      result: null,
      exceptions: [exception(1)],
    });
    const fake = createFakeSupabase({
      rpc: {
        registry_status: status,
        list_registry_imports: [job()],
        get_registry_import: detail,
      },
    });
    const repo = createSupabaseSyncRepository(fake.deps);
    expect(await repo.getStatus()).toEqual(status);
    expect(await repo.listJobs()).toHaveLength(1);
    expect(await repo.getJob(IMPORT)).toEqual(detail);
    await expect(repo.getJob('x')).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('registry exceptions', () => {
  it('lists with the SQL filters and drops "all"', async () => {
    const fake = createFakeSupabase({
      rpc: { list_registry_exceptions: [exception(1), exception(2)] },
    });
    const repo = createSupabaseSyncRepository(fake.deps);
    expect(await repo.listExceptions({ status: 'open', kind: 'all' })).toHaveLength(2);
    expect(fake.rpcCalls('list_registry_exceptions')[0]?.args).toEqual({ p_status: 'open' });
    await repo.listExceptions();
    expect(fake.rpcCalls('list_registry_exceptions')[1]?.args).toEqual({});
  });

  it('reads the job detail when a job id is set (SQL has no job filter)', async () => {
    const detail = contractFixture(RegistryImportDetailSchema, {
      job: job(),
      result: null,
      exceptions: [exception(1), exception(2, { status: 'ignored' })],
    });
    const fake = createFakeSupabase({ rpc: { get_registry_import: detail } });
    const items = await createSupabaseSyncRepository(fake.deps).listExceptions({
      jobId: IMPORT,
      status: 'open',
    });
    expect(items.map((e) => e.externalRef)).toEqual(['R-1']);
    expect(fake.rpcCalls('list_registry_exceptions')).toHaveLength(0);
  });

  it('resolves and ignores with the request id and optional ids', async () => {
    const resolved = contractFixture(RegistryExceptionSchema, exception(1));
    const fake = createFakeSupabase({
      rpc: { resolve_registry_exception: resolved, ignore_registry_exception: resolved },
    });
    const repo = createSupabaseSyncRepository(fake.deps);
    await idempotent(() =>
      repo.resolveException(uuid(401), {
        action: 'map_position',
        note: 'ok',
        mappingId: uuid(700),
      }),
    );
    await idempotent(() => repo.ignoreException(uuid(401), 'not needed'));
    const resolve = fake.rpcCalls('resolve_registry_exception')[0]?.args;
    expect(resolve).toMatchObject({
      p_id: uuid(401),
      p_action: 'map_position',
      p_note: 'ok',
      p_mapping_id: uuid(700),
      p_request_id: ANY_ID,
    });
    expect(resolve).not.toHaveProperty('p_chapter_id');
    expect(fake.rpcCalls('ignore_registry_exception')[0]?.args).toMatchObject({
      p_id: uuid(401),
      p_note: 'not needed',
      p_request_id: ANY_ID,
    });
  });
});
