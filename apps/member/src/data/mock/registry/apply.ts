import { appendAudit, db, type RegistryPersonRecord } from '@/data/store';
import type {
  ID,
  ImportedPosition,
  LocalizedText,
  PositionChange,
  RoleChange,
  Subject,
  SyncResult,
} from '@/domain';
import { positionAssignmentId } from '@/domain/rules/mappings';
import { clock } from '@/lib/clock';

import { chapterName, msg } from '../helpers';
import { POSITION_SOURCE } from '../seed/demoAccounts';
import { positionDefinition } from '../seed/positions';
import { roleLabel, scopeLabel } from '../services/labels';
import { notifyUsers } from '../services/notify';
import { applyRegistryRole } from '../services/roles';

import { raiseException } from './exceptions';
import { importRows, type Plan } from './plan';

/**
 * `registry_import_apply`: writes the plan. It never creates accounts, never edits a member's
 * profile or status and never suspends anyone. The only member field touched is the display copy
 * of the imported position (mock-only denormalisation; the database reads `registry_people`).
 * Everything that can fail runs before the first write, so a failed apply changes nothing.
 */

export const APPLY_FAILURE_CODE = 'apply_failed';
const PURGE_DAYS = 30;

let fault: (() => void) | null = null;
/** Tests: make the next apply fail before it writes anything (`null` removes the fault). */
export function setApplyFault(next: (() => void) | null): void {
  fault = next;
}

function titleFor(code: string, en: string | null, bg: string | null): { en: string; bg: string } {
  const definition = positionDefinition(code);
  return {
    en: en ?? definition?.title.en ?? code,
    bg: bg ?? definition?.title.bg ?? code,
  };
}

/** Audit entry for one role change made by the registry (the actor is the administrator). */
export function auditRoleChange(actor: Subject, change: RoleChange): void {
  const member = db.get('members', change.userId);
  appendAudit(actor, {
    action: change.toRole ? 'role.assigned' : 'role.removed',
    entityType: 'role_assignment',
    entityId: positionAssignmentId(change.userId),
    chapterId: member?.chapterId ?? null,
    summary: msg('messages.audit.roleSynced', {
      name: change.displayName,
      role: roleLabel(change.toRole),
      scope: scopeLabel(
        change.scope ?? { level: 'chapter', chapterIds: [member?.chapterId ?? ''] },
        chapterName,
      ),
    }),
    metadata: { from: change.fromRole, to: change.toRole, mappingId: change.mappingId },
  });
}

export function failedResult(importId: ID): SyncResult {
  return {
    jobId: importId,
    counts: { imported: 0, updated: 0, unchanged: 0, deactivated: 0 },
    errors: [
      {
        externalRef: 'REGISTRY',
        code: APPLY_FAILURE_CODE,
        message: {
          en: 'The import could not be applied and nothing was changed. Upload the file again.',
          bg: 'Импортът не можа да бъде приложен и нищо не е променено. Качете файла отново.',
        } satisfies LocalizedText,
      },
    ],
    positionChanges: [],
    roleChanges: [],
  };
}

/** Raises the exceptions of a plan (used by validation; re-validation rebuilds them). */
export function raisePlanExceptions(importId: ID, plan: Plan): number {
  let created = 0;
  for (const planned of plan.exceptions) {
    const exception = raiseException({
      kind: planned.kind,
      externalRef: planned.externalRef,
      jobId: importId,
      code: planned.code,
    });
    if (exception) created += 1;
  }
  return created;
}

/** Applies a validated import; returns the result (the caller marks the job). */
export function applyPlan(importId: ID, plan: Plan, actor: Subject): SyncResult {
  fault?.();
  const at = clock.nowIso();
  const rows = new Map(importRows(importId).map((r) => [r.rowNo, r]));

  const positionChanges: PositionChange[] = [];
  const roleChanges: RoleChange[] = [];

  db.transaction(() => {
    const touched: ID[] = [];
    for (const planned of plan.rows) {
      const row = rows.get(planned.rowNo);
      if (!row || planned.action === 'skip') continue;

      const person: RegistryPersonRecord = {
        id: row.demId,
        demId: row.demId,
        externalRef: row.externalRef,
        chapterCode: row.chapterCode,
        positionCode: row.positionCode,
        positionTitleEn: row.positionTitleEn,
        positionTitleBg: row.positionTitleBg,
        memberType: row.memberType,
        registryStatus: row.registryStatus,
        identityKey: row.identityKey,
        updatedAt: at,
      };
      db.upsert('registryPeople', person);
      db.update('registryImportRows', row.id, { planAction: planned.action });

      const member = planned.matchedUserId ? db.get('members', planned.matchedUserId) : undefined;
      if (!member || planned.action === 'left') continue;

      // Display copy of the imported position + the position change.
      const previous = member.importedPosition;
      if ((previous?.code ?? null) !== row.positionCode) {
        const toTitle = row.positionCode
          ? titleFor(row.positionCode, row.positionTitleEn, row.positionTitleBg)
          : null;
        positionChanges.push({
          userId: member.userId,
          displayName: member.displayName,
          fromCode: previous?.code ?? null,
          toCode: row.positionCode,
          fromTitle: previous?.title ?? null,
          toTitle,
        });
        let position: ImportedPosition | null = null;
        if (row.positionCode && toTitle) {
          const level =
            positionDefinition(row.positionCode)?.level ??
            (row.positionCode.startsWith('NAT_') ? 'national' : 'chapter');
          position = {
            code: row.positionCode,
            title: toTitle,
            level,
            chapterId: level === 'chapter' ? member.chapterId : null,
            source: POSITION_SOURCE,
            externalId: row.externalRef,
            importedAt: at,
            isDemoData: true,
          };
        }
        db.update('members', member.userId, { importedPosition: position });
      }
      touched.push(member.userId);
    }

    for (const userId of touched) {
      const { change } = applyRegistryRole(userId, { at, actor, jobId: importId });
      if (!change) continue;
      roleChanges.push(change);
      auditRoleChange(actor, change);
    }

    for (const change of positionChanges) {
      if (!change.toTitle) continue;
      notifyUsers([change.userId], {
        category: 'chapter',
        title: msg('messages.notifications.positionUpdated.title'),
        body: msg('messages.notifications.positionUpdated.body', { position: change.toTitle }),
        link: null,
        actorId: null,
      });
    }
  });

  const exceptions = db.count(
    'registryExceptions',
    (e) => e.status === 'open' && e.jobId === importId,
  );
  const purgeAt = new Date(Date.parse(at) + PURGE_DAYS * 86_400_000).toISOString();
  db.update('registryImports', importId, {
    status: 'applied',
    appliedAt: at,
    counts: plan.counts,
    purgeAt,
  });
  const result: SyncResult = {
    jobId: importId,
    counts: plan.counts,
    errors: [],
    positionChanges,
    roleChanges,
  };
  db.upsert('registryImportChanges', { id: importId, ...result });

  const params = { updated: plan.counts.imported + plan.counts.updated, errors: 0, exceptions };
  appendAudit(actor, {
    action: 'sync.completed',
    entityType: 'sync_job',
    entityId: importId,
    chapterId: null,
    summary: msg('messages.audit.syncCompleted', params),
    metadata: { importId, ...params },
  });
  notifyUsers([actor.userId], {
    category: 'system',
    title: msg('admin.notifications.importSucceeded.title'),
    body: msg('admin.notifications.importSucceeded.body', {
      imported: plan.counts.imported,
      updated: plan.counts.updated,
      exceptions,
    }),
    link: null,
    actorId: null,
  });
  return result;
}
