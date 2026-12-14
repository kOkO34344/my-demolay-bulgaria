import { ForbiddenError, ValidationError } from '@/data/errors';
import { db, type RegistryImportRowRecord } from '@/data/store';
import { registryRowSchema, REGISTRY_ROW_LIMITS } from '@/domain/schemas';
import type { ID, RegistryRowInput } from '@/domain';
import { identityKey, isRegistryAdult } from '@/domain/rules/registry';
import { clock } from '@/lib/clock';

/**
 * `registry_import_stage`: validates a batch of rows and stores them WITHOUT names or birth dates.
 * The names and the date of birth are reduced to the identity key here and dropped. The batch is
 * all or nothing.
 */
export function stageRows(importId: ID, rows: readonly RegistryRowInput[]): number {
  const job = db.require('registryImports', importId, 'sync_job');
  if (job.status !== 'staging') throw new ForbiddenError('invalid_transition');
  if (!Array.isArray(rows) || rows.length > REGISTRY_ROW_LIMITS.batch) {
    throw new ValidationError({ rows: 'dbCore.errors.invalidInput' });
  }
  const existing = db.find('registryImportRows', (r) => r.importId === importId);
  if (existing.length + rows.length > job.rowCount) {
    throw new ValidationError({ rows: 'admin.errors.rowCountExceeded' });
  }

  const taken = new Set(existing.map((r) => r.rowNo));
  const salt = db.getMeta('registrySalt');
  const now = clock.now();
  const stored: RegistryImportRowRecord[] = [];
  for (const raw of rows) {
    const parsed = registryRowSchema.safeParse(raw);
    if (!parsed.success) throw new ValidationError({ rows: 'dbCore.errors.invalidInput' });
    const row = parsed.data;
    if (taken.has(row.rowNo)) throw new ValidationError({ rows: 'admin.errors.duplicateRow' });
    taken.add(row.rowNo);
    stored.push({
      id: `${importId}:${row.rowNo}`,
      importId,
      rowNo: row.rowNo,
      externalRef: row.externalRef,
      demId: row.demId,
      chapterCode: row.chapterCode,
      positionCode: row.positionCode ?? null,
      positionTitleEn: row.positionTitleEn ?? null,
      positionTitleBg: row.positionTitleBg ?? null,
      memberType: row.memberType,
      registryStatus: row.registryStatus,
      isAdult: isRegistryAdult(row.birthDate, now),
      parentalConsentDate: row.parentalConsentDate ?? null,
      identityKey: identityKey(row.demId, row.birthDate, row.lastName, salt),
      planAction: null,
      matchedUserId: null,
    });
  }
  db.transaction(() => {
    for (const row of stored) db.upsert('registryImportRows', row);
  });
  return stored.length;
}
