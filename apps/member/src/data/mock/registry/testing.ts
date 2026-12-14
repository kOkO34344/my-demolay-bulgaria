import { createMockSyncRepository } from '@/data/mock/repositories/syncRepository';
import type { RegistryRowInput, SyncJobDetail, ValidateImportResult } from '@/domain';
import { checkRegistryFile } from '@/features/sync/lib/registryFile';

/** Test helper: runs the whole upload pipeline (browser check, create, stage, validate). */
export async function uploadCsv(
  csv: string,
  filename = 'di-export-test.csv',
): Promise<{
  importId: string;
  validated: ValidateImportResult;
  rows: RegistryRowInput[];
  detail: SyncJobDetail;
}> {
  const sync = createMockSyncRepository();
  const checked = await checkRegistryFile(new File([csv], filename, { type: 'text/csv' }));
  if (checked.problems.length > 0) {
    throw new Error(`file problems: ${JSON.stringify(checked.problems)}`);
  }
  const importId = await sync.createImport({
    filename,
    sha256: checked.sha256,
    rowCount: checked.rows.length,
  });
  for (let at = 0; at < checked.rows.length; at += 500) {
    await sync.stageRows(importId, checked.rows.slice(at, at + 500));
  }
  const validated = await sync.validateImport(importId);
  return { importId, validated, rows: checked.rows, detail: await sync.getJob(importId) };
}
