import {
  IntegrationStatusSchema,
  RegistryExceptionListSchema,
  RegistryExceptionSchema,
  RegistryImportDetailSchema,
  RegistryImportListSchema,
  RegistryResultSchema,
} from '@db/contracts/admin';
import { z } from 'zod';

import { NotFoundError } from '@/data/errors';
import type { SyncRepository } from '@/data/repositories';
import type { SyncException, SyncExceptionQuery, SyncJobDetail, SyncResult } from '@/domain';

import { isUuid } from '../dto';
import { callRpc, type SupabaseDeps } from '../rpc';

/** `registry_import_stage` takes at most 500 rows a call. */
export const STAGE_BATCH_SIZE = 500;
/** `list_registry_exceptions` returns at most 500 rows. */
const MAX_EXCEPTIONS = 500;

const id = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
const validateResultSchema = z.strictObject({
  importId: id,
  planHash: z.string(),
  counts: z.strictObject({
    imported: z.number().int(),
    updated: z.number().int(),
    unchanged: z.number().int(),
    deactivated: z.number().int(),
  }),
  exceptionCount: z.number().int().min(0),
});

const notFound = (importId: string) => new NotFoundError('registry_import', importId);

/** The exceptions of one import filtered like `list_registry_exceptions` does, newest first. */
function filterExceptions(items: SyncException[], query: SyncExceptionQuery): SyncException[] {
  return items
    .filter((e) => !query.status || query.status === 'all' || e.status === query.status)
    .filter((e) => !query.kind || query.kind === 'all' || e.kind === query.kind)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
    .slice(0, MAX_EXCEPTIONS);
}

/**
 * Supabase implementation of `SyncRepository` (M4a.10). The browser parses the CSV; rows are staged
 * in batches and the server builds the plan. Nothing from the file is logged or put in an error.
 */
export function createSupabaseSyncRepository(deps: SupabaseDeps): SyncRepository {
  async function getJob(jobId: string): Promise<SyncJobDetail> {
    if (!isUuid(jobId)) throw notFound(jobId);
    const dto = await callRpc(
      deps,
      'get_registry_import',
      { p_id: jobId },
      { entity: { type: 'registry_import', id: jobId }, contract: RegistryImportDetailSchema },
    );
    return dto as unknown as SyncJobDetail;
  }

  return {
    async getStatus() {
      const dto = await callRpc(deps, 'registry_status', {}, { contract: IntegrationStatusSchema });
      return dto;
    },

    async listJobs() {
      const dto = await callRpc(
        deps,
        'list_registry_imports',
        {},
        { contract: RegistryImportListSchema },
      );
      return dto ?? [];
    },

    getJob,

    async createImport(input) {
      const created = await callRpc<string>(
        deps,
        'registry_import_create',
        { p_filename: input.filename, p_sha256: input.sha256, p_row_count: input.rowCount },
        { audited: true },
      );
      return created;
    },

    async stageRows(importId, rows) {
      if (!isUuid(importId)) throw notFound(importId);
      let staged = 0;
      for (let start = 0; start < rows.length; start += STAGE_BATCH_SIZE) {
        const count = await callRpc<number>(
          deps,
          'registry_import_stage',
          { p_import_id: importId, p_rows: rows.slice(start, start + STAGE_BATCH_SIZE) },
          { entity: { type: 'registry_import', id: importId } },
        );
        staged += count ?? 0;
      }
      return staged;
    },

    async validateImport(importId) {
      if (!isUuid(importId)) throw notFound(importId);
      return callRpc(
        deps,
        'registry_import_validate',
        { p_import_id: importId },
        {
          audited: true,
          entity: { type: 'registry_import', id: importId },
          contract: validateResultSchema,
        },
      );
    },

    async applyImport(importId, planHash) {
      if (!isUuid(importId)) throw notFound(importId);
      const dto = await callRpc(
        deps,
        'registry_import_apply',
        { p_import_id: importId, p_plan_hash: planHash },
        {
          audited: true,
          entity: { type: 'registry_import', id: importId },
          contract: RegistryResultSchema,
        },
      );
      return dto as unknown as SyncResult;
    },

    async discardImport(importId) {
      if (!isUuid(importId)) throw notFound(importId);
      // SQL answers with `{ id, status }`; the interface resolves void (row R4).
      await callRpc(
        deps,
        'registry_import_discard',
        { p_import_id: importId },
        { audited: true, entity: { type: 'registry_import', id: importId } },
      );
    },

    async listExceptions(query = {}) {
      // SQL has no job filter (row R4): one import's exceptions come with `get_registry_import`.
      if (query.jobId) {
        const detail = await getJob(query.jobId);
        return filterExceptions(detail.exceptions, query);
      }
      const dto = await callRpc(
        deps,
        'list_registry_exceptions',
        { p_status: query.status ?? null, p_kind: query.kind ?? null },
        { contract: RegistryExceptionListSchema },
      );
      return (dto ?? []) as unknown as SyncException[];
    },

    async resolveException(exceptionId, input) {
      if (!isUuid(exceptionId)) throw new NotFoundError('registry_exception', exceptionId);
      const dto = await callRpc(
        deps,
        'resolve_registry_exception',
        {
          p_id: exceptionId,
          p_action: input.action,
          p_note: input.note,
          p_mapping_id: input.mappingId ?? null,
          p_chapter_id: input.chapterId ?? null,
        },
        {
          audited: true,
          entity: { type: 'registry_exception', id: exceptionId },
          contract: RegistryExceptionSchema,
        },
      );
      return dto as unknown as SyncException;
    },

    async ignoreException(exceptionId, note) {
      if (!isUuid(exceptionId)) throw new NotFoundError('registry_exception', exceptionId);
      const dto = await callRpc(
        deps,
        'ignore_registry_exception',
        { p_id: exceptionId, p_note: note },
        {
          audited: true,
          entity: { type: 'registry_exception', id: exceptionId },
          contract: RegistryExceptionSchema,
        },
      );
      return dto as unknown as SyncException;
    },
  };
}
