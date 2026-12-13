import { z } from 'zod';

import { roleAssignmentSchema, specialAssignmentSchema } from './foundation';

/**
 * Admin contracts (M3.6): exact key sets and the zod schemas the shape check
 * (supabase/tools/shape-check.ts, manifest tests/shape-manifests/admin.json) parses RPC output with.
 * No domain type is edited in M3; every difference from the TypeScript types is an override here
 * (M4 prerequisites, listed in the M3.6 notes):
 *  - IntegrationStatus: registry_status() returns {lastImportAt, lastImportStatus, importedMemberCount,
 *    openExceptionCount}. The demo-only fields (connected, mode, providerLabel, nextScheduledAt) and the
 *    job-level stage, progress and trigger fields do not exist for a CSV import.
 *  - SyncJob: an import job carries filename, row count and the import statuses
 *    (staging, validated, applying, applied, failed, discarded) instead of stage and progress.
 *  - SYNC_EXCEPTION_KINDS gains left_registry, missing_consent and identity_mismatch.
 *  - AUDIT_ACTIONS and the auditActions labels gain sync.validated, sync.failed and sync.discarded.
 */

export const ROLE_ASSIGNMENT_FIELDS = [
  'id',
  'userId',
  'role',
  'scope',
  'source',
  'mappingId',
  'assignedBy',
  'assignedAt',
  'reason',
  'endedAt',
] as const;
export const SPECIAL_ASSIGNMENT_FIELDS = [
  'id',
  'userId',
  'permission',
  'scope',
  'startsAt',
  'endsAt',
  'reason',
  'approverId',
  'createdBy',
  'createdAt',
  'revokedAt',
  'revokedBy',
  'revokeReason',
] as const;
export const POSITION_ROLE_MAPPING_FIELDS = [
  'id',
  'positionCode',
  'positionTitle',
  'role',
  'scopeLevel',
  'priority',
  'active',
  'notes',
  'updatedAt',
  'updatedBy',
] as const;
export const MAPPING_PREVIEW_FIELDS = [
  'positionCode',
  'matchedMapping',
  'role',
  'scopeLevel',
  'exampleScope',
  'affectedMemberCount',
] as const;
export const IMPORTED_POSITION_FIELDS = [
  'code',
  'title',
  'level',
  'memberCount',
  'mappingId',
] as const;
export const INTEGRATION_STATUS_FIELDS = [
  'lastImportAt',
  'lastImportStatus',
  'importedMemberCount',
  'openExceptionCount',
] as const;
export const REGISTRY_JOB_FIELDS = [
  'id',
  'filename',
  'status',
  'rowCount',
  'uploadedBy',
  'uploadedAt',
  'appliedAt',
  'counts',
] as const;
export const REGISTRY_RESULT_FIELDS = [
  'jobId',
  'counts',
  'errors',
  'positionChanges',
  'roleChanges',
] as const;
export const REGISTRY_EXCEPTION_FIELDS = [
  'id',
  'jobId',
  'kind',
  'externalRef',
  'details',
  'status',
  'resolution',
  'createdAt',
] as const;
export const CHECK_ASSIGN_ROLE_FIELDS = ['allowed', 'reason'] as const;

const id = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
const isoDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
const localized = z.strictObject({ en: z.string(), bg: z.string() });
const scopeLevel = z.enum(['self', 'chapter', 'multi_chapter', 'national', 'system']);
const scope = z.strictObject({ level: scopeLevel, chapterIds: z.array(id).optional() });
const personRef = z.strictObject({ id, displayName: localized, avatarUrl: z.string().nullable() });
const counts = z.strictObject({
  imported: z.number().int(),
  updated: z.number().int(),
  unchanged: z.number().int(),
  deactivated: z.number().int(),
});

export const RoleAssignmentSchema = roleAssignmentSchema;
export const SpecialAssignmentSchema = specialAssignmentSchema;

export const PositionRoleMappingSchema = z.strictObject({
  id,
  positionCode: z.string(),
  positionTitle: localized,
  role: z.string().nullable(),
  scopeLevel: z.enum(['chapter', 'multi_chapter', 'national', 'system']),
  priority: z.number().int().min(0).max(1000),
  active: z.boolean(),
  notes: z.string(),
  updatedAt: isoDateTime,
  updatedBy: id.nullable(),
});

export const MappingPreviewSchema = z.strictObject({
  positionCode: z.string(),
  matchedMapping: PositionRoleMappingSchema.nullable(),
  role: z.string().nullable(),
  scopeLevel: z.enum(['chapter', 'multi_chapter', 'national', 'system']).nullable(),
  exampleScope: scope.nullable(),
  affectedMemberCount: z.number().int().min(0),
});

export const ImportedPositionSchema = z.strictObject({
  code: z.string(),
  title: localized,
  level: z.enum(['chapter', 'national']),
  memberCount: z.number().int().min(0),
  mappingId: id.nullable(),
});

export const CheckAssignRoleSchema = z.strictObject({
  allowed: z.boolean(),
  reason: z.string().nullable(),
});

export const IntegrationStatusSchema = z.strictObject({
  lastImportAt: isoDateTime.nullable(),
  lastImportStatus: z
    .enum(['staging', 'validated', 'applying', 'applied', 'failed', 'discarded'])
    .nullable(),
  importedMemberCount: z.number().int().min(0),
  openExceptionCount: z.number().int().min(0),
});

export const RegistryJobSchema = z.strictObject({
  id,
  filename: z.string(),
  status: z.enum(['staging', 'validated', 'applying', 'applied', 'failed', 'discarded']),
  rowCount: z.number().int().min(0),
  uploadedBy: personRef.nullable(),
  uploadedAt: isoDateTime,
  appliedAt: isoDateTime.nullable(),
  counts,
});

export const RegistryExceptionSchema = z.strictObject({
  id,
  jobId: id.nullable(),
  kind: z.enum([
    'unmapped_position',
    'duplicate_member',
    'unknown_chapter',
    'conflict',
    'left_registry',
    'missing_consent',
    'identity_mismatch',
  ]),
  externalRef: z.string(),
  details: localized,
  status: z.enum(['open', 'resolved', 'ignored']),
  resolution: z
    .strictObject({
      action: z.string().nullable(),
      note: z.string(),
      resolvedBy: id,
      resolvedAt: isoDateTime,
      mappingId: id.nullable(),
    })
    .nullable(),
  createdAt: isoDateTime,
});

export const RegistryResultSchema = z.strictObject({
  jobId: id,
  counts,
  errors: z.array(
    z.strictObject({ externalRef: z.string(), code: z.string().optional(), message: localized }),
  ),
  positionChanges: z.array(
    z.strictObject({
      userId: id,
      displayName: localized,
      fromCode: z.string().nullable(),
      toCode: z.string().nullable(),
      fromTitle: localized.nullable(),
      toTitle: localized.nullable(),
    }),
  ),
  roleChanges: z.array(
    z.strictObject({
      userId: id,
      displayName: localized,
      fromRole: z.string().nullable(),
      toRole: z.string().nullable(),
      scope: scope.nullable(),
      mappingId: id.nullable(),
    }),
  ),
});

export const RegistryImportDetailSchema = z.strictObject({
  job: RegistryJobSchema,
  result: RegistryResultSchema.nullable(),
  exceptions: z.array(RegistryExceptionSchema),
});
export const RegistryImportListSchema = z.array(RegistryJobSchema);
export const RegistryExceptionListSchema = z.array(RegistryExceptionSchema);
