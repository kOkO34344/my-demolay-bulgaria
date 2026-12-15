import { can } from '@/auth/policy';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/data/errors';
import type { SyncRepository } from '@/data/repositories';
import {
  appendAudit,
  assertCan,
  db,
  mockCall,
  requireSubject,
  type RegistryImportRecord,
} from '@/data/store';
import {
  CHAPTER_CODE_PATTERN,
  createImportSchema,
  ignoreSyncExceptionSchema,
  resolveSyncExceptionSchema,
} from '@/domain/schemas';
import {
  OPEN_SYNC_JOB_STATUSES,
  type ID,
  type IntegrationStatus,
  type SyncException,
  type SyncExceptionResolution,
  type SyncJob,
  type SyncJobDetail,
  type SyncResult,
  type ValidateImportResult,
} from '@/domain';
import { allowedResolutionActions } from '@/domain/rules/registry';
import { clock } from '@/lib/clock';
import { createId } from '@/lib/ids';
import { paths } from '@/lib/routes';

import { msg, personRef, validateInput } from '../helpers';
import {
  APPLY_FAILURE_CODE,
  applyPlan,
  auditRoleChange,
  failedResult,
  raisePlanExceptions,
} from '../registry/apply';
import { buildPlan, importRows } from '../registry/plan';
import { buildDemoSample } from '../registry/sample';
import { stageRows } from '../registry/staging';
import { notifyUsers } from '../services/notify';
import { applyRegistryRole } from '../services/roles';
import { activeUsersWhere } from '../services/subjects';

/**
 * Registry import (the DI export as a CSV file). Follows the database RPCs: `registry_import_*`,
 * `list_registry_*`, `resolve_registry_exception`. See docs/milestones/M2c.md R1 to R9.
 */

const MAX_JOBS = 100;
const MAX_EXCEPTIONS = 500;

const newestFirst = (a: RegistryImportRecord, b: RegistryImportRecord): number =>
  b.uploadedAt.localeCompare(a.uploadedAt) || b.id.localeCompare(a.id);

function toJob(record: RegistryImportRecord): SyncJob {
  return {
    id: record.id,
    filename: record.filename,
    status: record.status,
    rowCount: record.rowCount,
    uploadedBy:
      record.uploadedBy && db.get('members', record.uploadedBy)
        ? personRef(record.uploadedBy)
        : null,
    uploadedAt: record.uploadedAt,
    appliedAt: record.appliedAt,
    counts: record.counts,
  };
}

function requireImport(id: ID): RegistryImportRecord {
  const record = db.get('registryImports', id);
  if (!record) throw new NotFoundError('sync_job', id);
  return record;
}

function openException(id: ID): SyncException {
  const exception = db.get('registryExceptions', id);
  if (!exception) throw new NotFoundError('sync_exception', id);
  if (exception.status !== 'open') throw new ConflictError('admin.errors.exceptionClosed');
  return exception;
}

function removeOpenExceptions(importId: ID): void {
  for (const exception of db.find(
    'registryExceptions',
    (e) => e.jobId === importId && e.status === 'open',
  )) {
    db.remove('registryExceptions', exception.id);
  }
}

function exceptionCountFor(importId: ID): number {
  return db.count('registryExceptions', (e) => e.jobId === importId);
}

/** The chapter code an `unknown_chapter` exception is about (from the staged row, else its text). */
function chapterCodeOf(exception: SyncException): string | null {
  const row = db.find(
    'registryImportRows',
    (r) => r.externalRef === exception.externalRef && r.importId === exception.jobId,
  )[0];
  if (row) return row.chapterCode;
  return (
    /chapter code ([A-Za-z0-9_-]{2,32})/.exec(exception.details.en)?.[1]?.toUpperCase() ?? null
  );
}

export function createMockSyncRepository(): SyncRepository {
  return {
    getStatus: () =>
      mockCall((): IntegrationStatus => {
        assertCan(requireSubject(), 'integration.read');
        const last = db
          .find('registryImports', (i) => i.status !== 'discarded')
          .sort(newestFirst)[0];
        return {
          lastImportAt: last ? (last.appliedAt ?? last.uploadedAt) : null,
          lastImportStatus: last?.status ?? null,
          importedMemberCount: db.count('registryPeople'),
          openExceptionCount: db.count('registryExceptions', (e) => e.status === 'open'),
        };
      }),

    listJobs: () =>
      mockCall((): SyncJob[] => {
        assertCan(requireSubject(), 'integration.read');
        return db.list('registryImports').sort(newestFirst).slice(0, MAX_JOBS).map(toJob);
      }),

    getJob: (jobId) =>
      mockCall((): SyncJobDetail => {
        assertCan(requireSubject(), 'integration.read');
        const record = requireImport(jobId);
        const stored =
          record.status === 'applied' || record.status === 'failed'
            ? db.get('registryImportChanges', jobId)
            : undefined;
        let result: SyncResult | null = null;
        if (stored) {
          const { id: _id, ...rest } = stored;
          result = rest;
        }
        return {
          job: toJob(record),
          result,
          exceptions: db
            .find('registryExceptions', (e) => e.jobId === jobId)
            .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)),
        };
      }),

    createImport: (input) =>
      mockCall((): ID => {
        const subject = requireSubject();
        assertCan(subject, 'integration.manage');
        const parsed = createImportSchema.safeParse(input);
        if (!parsed.success) throw new ValidationError({}, 'dbCore.errors.invalidInput');
        const data = parsed.data;
        if (
          db.count('registryImports', (i) => OPEN_SYNC_JOB_STATUSES.some((s) => s === i.status)) > 0
        ) {
          throw new ConflictError('admin.errors.importRunning');
        }
        const id = createId('imp');
        db.transaction(() => {
          db.upsert('registryImports', {
            id,
            filename: data.filename,
            sha256: data.sha256,
            status: 'staging',
            rowCount: data.rowCount,
            uploadedBy: subject.userId,
            uploadedAt: clock.nowIso(),
            appliedAt: null,
            counts: { imported: 0, updated: 0, unchanged: 0, deactivated: 0 },
            planHash: null,
            purgeAt: null,
          });
          appendAudit(subject, {
            action: 'sync.started',
            entityType: 'sync_job',
            entityId: id,
            chapterId: null,
            summary: msg('admin.audit.importStarted'),
            metadata: { importId: id, filename: data.filename, rowCount: data.rowCount },
          });
        });
        return id;
      }),

    stageRows: (importId, rows) =>
      mockCall((): number => {
        assertCan(requireSubject(), 'integration.manage');
        return stageRows(importId, rows);
      }),

    validateImport: (importId) =>
      mockCall((): ValidateImportResult => {
        const subject = requireSubject();
        assertCan(subject, 'integration.manage');
        const record = requireImport(importId);
        if (record.status !== 'staging' && record.status !== 'validated') {
          throw new ForbiddenError('invalid_transition');
        }
        if (db.count('registryImportRows', (r) => r.importId === importId) !== record.rowCount) {
          throw new ValidationError({ rows: 'admin.errors.rowCountMismatch' });
        }
        const firstValidation = record.status === 'staging';
        const result = db.transaction((): ValidateImportResult => {
          removeOpenExceptions(importId);
          const plan = buildPlan(importId);
          for (const planned of plan.rows) {
            db.update('registryImportRows', `${importId}:${planned.rowNo}`, {
              planAction: planned.action,
              matchedUserId: planned.matchedUserId,
            });
          }
          raisePlanExceptions(importId, plan);
          const exceptionCount = exceptionCountFor(importId);
          db.update('registryImports', importId, {
            status: 'validated',
            counts: plan.counts,
            planHash: plan.hash,
          });
          appendAudit(subject, {
            action: 'sync.validated',
            entityType: 'sync_job',
            entityId: importId,
            chapterId: null,
            summary: msg('admin.audit.importValidated', {
              rows: record.rowCount,
              exceptions: exceptionCount,
            }),
            metadata: { importId, rows: record.rowCount, exceptions: exceptionCount },
          });
          return { importId, planHash: plan.hash, counts: plan.counts, exceptionCount };
        });
        if (firstValidation && !can(subject, 'system.manage')) {
          notifyUsers(
            activeUsersWhere((s) => can(s, 'system.manage')),
            {
              category: 'system',
              title: msg('admin.notifications.importWaiting.title'),
              body: msg('admin.notifications.importWaiting.body', {
                rows: record.rowCount,
                exceptions: result.exceptionCount,
              }),
              link: { to: paths.adminSection('sync'), entityType: 'sync_job', entityId: importId },
              actorId: subject.userId,
            },
          );
        }
        return result;
      }),

    applyImport: (importId, planHash) =>
      mockCall((): SyncResult => {
        const subject = requireSubject();
        assertCan(subject, 'integration.manage');
        assertCan(subject, 'system.manage');
        const record = requireImport(importId);
        if (record.status !== 'validated') throw new ConflictError('admin.errors.planStale');
        const fresh = buildPlan(importId);
        if (record.planHash !== planHash || fresh.hash !== planHash) {
          throw new ConflictError('admin.errors.planStale');
        }
        db.update('registryImports', importId, { status: 'applying' });
        try {
          return applyPlan(importId, fresh, subject);
        } catch {
          const result = failedResult(importId);
          db.transaction(() => {
            db.update('registryImports', importId, { status: 'failed' });
            db.upsert('registryImportChanges', { id: importId, ...result });
            appendAudit(subject, {
              action: 'sync.failed',
              entityType: 'sync_job',
              entityId: importId,
              chapterId: null,
              summary: msg('admin.audit.importFailed', { code: APPLY_FAILURE_CODE }),
              metadata: { importId, code: APPLY_FAILURE_CODE },
            });
          });
          return result;
        }
      }),

    discardImport: (importId) =>
      mockCall((): void => {
        const subject = requireSubject();
        assertCan(subject, 'integration.manage');
        const record = requireImport(importId);
        if (record.status !== 'staging' && record.status !== 'validated') {
          throw new ForbiddenError('invalid_transition');
        }
        db.transaction(() => {
          for (const row of importRows(importId)) db.remove('registryImportRows', row.id);
          removeOpenExceptions(importId);
          db.update('registryImports', importId, { status: 'discarded', planHash: null });
          appendAudit(subject, {
            action: 'sync.discarded',
            entityType: 'sync_job',
            entityId: importId,
            chapterId: null,
            summary: msg('admin.audit.importDiscarded'),
            metadata: { importId },
          });
        });
      }),

    listExceptions: (query = {}) =>
      mockCall((): SyncException[] => {
        assertCan(requireSubject(), 'integration.read');
        return db
          .list('registryExceptions')
          .filter((e) => !query.status || query.status === 'all' || e.status === query.status)
          .filter((e) => !query.kind || query.kind === 'all' || e.kind === query.kind)
          .filter((e) => !query.jobId || e.jobId === query.jobId)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
          .slice(0, MAX_EXCEPTIONS);
      }),

    resolveException: (id, input) =>
      mockCall((): SyncException => {
        const subject = requireSubject();
        assertCan(subject, 'integration.manage');
        const data = validateInput(resolveSyncExceptionSchema, input);
        // resolve_registry_exception gates map_position right after validating the action.
        if (data.action === 'map_position') assertCan(subject, 'system.manage');
        const exception = openException(id);
        // The database refuses only this one combination; the other narrowing is display only.
        if (
          exception.kind === 'identity_mismatch' &&
          !allowedResolutionActions(exception.kind).includes(data.action)
        ) {
          throw new ValidationError({ action: 'validation.selectOption' });
        }

        const people = db.find('registryPeople', (p) => p.externalRef === exception.externalRef);
        if (data.action === 'map_position') {
          const mapping = data.mappingId ? db.get('positionMappings', data.mappingId) : undefined;
          const codes = new Set(people.map((p) => p.positionCode));
          const matches =
            !!mapping &&
            mapping.active &&
            (exception.kind !== 'unmapped_position' || codes.has(mapping.positionCode));
          if (!matches) throw new ValidationError({ mappingId: 'admin.errors.mappingMismatch' });
        }
        let chapterCode: string | null = null;
        if (data.action === 'assign_chapter') {
          chapterCode = chapterCodeOf(exception);
          if (!data.chapterId || !db.get('chapters', data.chapterId)) {
            throw new ValidationError({ chapterId: 'validation.selectOption' });
          }
          if (!chapterCode || !CHAPTER_CODE_PATTERN.test(chapterCode)) {
            throw new ValidationError({ chapterId: 'validation.invalidFormat' });
          }
          if (db.get('registryChapterCodes', chapterCode)) {
            throw new ValidationError({ chapterId: 'admin.errors.chapterCodeTaken' });
          }
        }

        const now = clock.nowIso();
        const resolution: SyncExceptionResolution = {
          action: data.action,
          note: data.note,
          resolvedBy: subject.userId,
          resolvedAt: now,
          mappingId: data.action === 'map_position' ? (data.mappingId ?? null) : null,
        };
        const resolved: SyncException = { ...exception, status: 'resolved', resolution };
        db.transaction(() => {
          db.upsert('registryExceptions', resolved);
          if (data.action === 'map_position') {
            for (const person of people) {
              const member = db.find('members', (m) => m.demId === person.demId)[0];
              if (!member) continue;
              const { change } = applyRegistryRole(member.userId, {
                at: now,
                actor: subject,
                jobId: exception.jobId,
              });
              if (change) auditRoleChange(subject, change);
            }
          }
          if (data.action === 'assign_chapter' && chapterCode && data.chapterId) {
            db.upsert('registryChapterCodes', {
              id: chapterCode,
              code: chapterCode,
              chapterId: data.chapterId,
              createdAt: now,
            });
            appendAudit(subject, {
              action: 'sync.exception_resolved',
              entityType: 'sync_exception',
              entityId: chapterCode,
              chapterId: data.chapterId,
              summary: msg('messages.audit.exceptionResolved', {
                ref: exception.externalRef,
                note: data.note,
              }),
              metadata: { exceptionId: id, chapterCode, chapterId: data.chapterId },
            });
          }
          appendAudit(subject, {
            action: 'sync.exception_resolved',
            entityType: 'sync_exception',
            entityId: id,
            chapterId: null,
            summary: msg('messages.audit.exceptionResolved', {
              ref: exception.externalRef,
              note: data.note,
            }),
            metadata: {
              kind: exception.kind,
              action: data.action,
              mappingId: resolution.mappingId,
            },
          });
        });
        return resolved;
      }),

    ignoreException: (id, note) =>
      mockCall((): SyncException => {
        const subject = requireSubject();
        assertCan(subject, 'integration.manage');
        const exception = openException(id);
        const data = validateInput(ignoreSyncExceptionSchema, { note });
        const ignored: SyncException = {
          ...exception,
          status: 'ignored',
          resolution: {
            action: null,
            note: data.note,
            resolvedBy: subject.userId,
            resolvedAt: clock.nowIso(),
            mappingId: null,
          },
        };
        db.transaction(() => {
          db.upsert('registryExceptions', ignored);
          appendAudit(subject, {
            action: 'sync.exception_ignored',
            entityType: 'sync_exception',
            entityId: id,
            chapterId: null,
            summary: msg('messages.audit.exceptionIgnored', {
              ref: exception.externalRef,
              note: data.note,
            }),
            metadata: { kind: exception.kind },
          });
        });
        return ignored;
      }),

    demoSample: () =>
      mockCall(() => {
        assertCan(requireSubject(), 'integration.manage');
        return buildDemoSample();
      }),
  };
}
