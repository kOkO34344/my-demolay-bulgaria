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
import type { SyncException, SyncJobDetail, SyncResult } from '@/domain';

import { isUuid } from '../dto';
import { callRpc, type SupabaseDeps } from '../rpc';

/** `registry_import_stage` takes at most 500 rows a call. */
const STAGE_BATCH = 500;

const validateSchema = z.strictObject({
  importId: z.uuid(),
  planHash: z.string(),
  counts: z.strictObject({
    imported: z.number().int(),
    updated: z.number().int(),
    unchanged: z.number().int(),
    deactivated: z.number().int(),
  }),
  exceptionCount: z.number().int().min(0),
});

/**
 * Supabase implementation of `SyncRepository` (M4a.10): the registry import. The browser parses
 * the CSV; the rows go to SQL in batches of 500 (no request id: staging is not audited), then
 * validate (a plan hash), apply (the hash comes back, `system.manage` is checked by SQL) or
 * discard. The file's content is never logged. `demoSample` is absent (demo only).
 */
export function createSupabaseSyncRepository(deps: SupabaseDeps): SyncRepository {
  const importEntity = (id: string) => ({ type: 'registry_import', id });
  const checkId = (id: string, type: string): void => {
    if (!isUuid(id)) throw new NotFoundError(type, id);
  };

  async function detail(jobId: string): Promise<SyncJobDetail> {
    checkId(jobId, 'registry_import');
    const dto = await callRpc(
      deps,
      'get_registry_import',
      { p_id: jobId },
      { entity: importEntity(jobId), contract: RegistryImportDetailSchema },
    );
    return dto as SyncJobDetail;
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

    getJob: detail,

    async createImport(input) {
      return callRpc<string>(
        deps,
        'registry_import_create',
        { p_filename: input.filename, p_sha256: input.sha256, p_row_count: input.rowCount },
        { audited: true },
      );
    },

    async stageRows(importId, rows) {
      checkId(importId, 'registry_import');
      let staged = 0;
      for (let start = 0; start < rows.length; start += STAGE_BATCH) {
        const count = await callRpc<number>(
          deps,
          'registry_import_stage',
          { p_import_id: importId, p_rows: rows.slice(start, start + STAGE_BATCH) },
          { entity: importEntity(importId) },
        );
        staged += count ?? 0;
      }
      return staged;
    },

    async validateImport(importId) {
      checkId(importId, 'registry_import');
      const dto = await callRpc(
        deps,
        'registry_import_validate',
        { p_import_id: importId },
        { audited: true, entity: importEntity(importId), contract: validateSchema },
      );
      return dto;
    },

    async applyImport(importId, planHash) {
      checkId(importId, 'registry_import');
      const dto = await callRpc(
        deps,
        'registry_import_apply',
        { p_import_id: importId, p_plan_hash: planHash },
        { audited: true, entity: importEntity(importId), contract: RegistryResultSchema },
      );
      return dto as SyncResult;
    },

    async discardImport(importId) {
      checkId(importId, 'registry_import');
      // The RPC answers `{ id, status }`; the screens want nothing back.
      await callRpc(
        deps,
        'registry_import_discard',
        { p_import_id: importId },
        { audited: true, entity: importEntity(importId) },
      );
    },

    async listExceptions(query = {}) {
      const status = query.status && query.status !== 'all' ? query.status : null;
      const kind = query.kind && query.kind !== 'all' ? query.kind : null;
      if (query.jobId) {
        // SQL has no job filter: the import's own exceptions are read instead.
        const { exceptions } = await detail(query.jobId);
        return exceptions.filter(
          (item) => (!status || item.status === status) && (!kind || item.kind === kind),
        );
      }
      const args: Record<string, unknown> = {};
      if (status) args.p_status = status;
      if (kind) args.p_kind = kind;
      const dto = await callRpc(deps, 'list_registry_exceptions', args, {
        contract: RegistryExceptionListSchema,
      });
      return (dto ?? []) as SyncException[];
    },

    async resolveException(id, input) {
      checkId(id, 'registry_exception');
      const args: Record<string, unknown> = {
        p_id: id,
        p_action: input.action,
        p_note: input.note,
      };
      if (input.mappingId) args.p_mapping_id = input.mappingId;
      if (input.chapterId) args.p_chapter_id = input.chapterId;
      const dto = await callRpc(deps, 'resolve_registry_exception', args, {
        audited: true,
        entity: { type: 'registry_exception', id },
        contract: RegistryExceptionSchema,
      });
      return dto as SyncException;
    },

    async ignoreException(id, note) {
      checkId(id, 'registry_exception');
      const dto = await callRpc(
        deps,
        'ignore_registry_exception',
        { p_id: id, p_note: note },
        {
          audited: true,
          entity: { type: 'registry_exception', id },
          contract: RegistryExceptionSchema,
        },
      );
      return dto as SyncException;
    },
  };
}
