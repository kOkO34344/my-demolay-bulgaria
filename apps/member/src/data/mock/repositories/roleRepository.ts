import {
  can,
  canCreateSpecialAssignment,
  canManageMappings,
  canRevokeSpecialAssignment,
  checkAssignRole,
  specialAssignmentState,
  type AssignRoleDenial,
} from '@/auth/policy';
import { PERMISSION_CATALOGUE } from '@/auth/permissions';
import { ROLE_DEFINITIONS, listRoleDefinitions } from '@/auth/roles';
import { isSpecialAssignable } from '@/auth/specialAssignments';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
  type ForbiddenReason,
} from '@/data/errors';
import type { RoleRepository } from '@/data/repositories';
import {
  appendAudit,
  assertCan,
  assignmentsFor,
  db,
  mockCall,
  requireSubject,
  type RegistryPersonRecord,
} from '@/data/store';
import { findMappingForPosition, scopeForMapping } from '@/domain/rules/mappings';
import {
  positionMappingInputSchema,
  revokeSpecialAssignmentSchema,
  roleAssignmentInputSchema,
  roleRemovalInputSchema,
  specialAssignmentInputSchema,
} from '@/domain/schemas';
import type {
  ID,
  ImportedPositionSummary,
  MappingPreview,
  PositionLevel,
  PositionRoleMapping,
  Role,
  RoleAssignment,
  RoleAssignmentView,
  Scope,
  SpecialAssignment,
  SpecialAssignmentView,
  Subject,
} from '@/domain';
import { PERMISSIONS } from '@/domain';
import { clock } from '@/lib/clock';
import { createId } from '@/lib/ids';

import { auditRoleChange } from '../registry/apply';
import { mappingIdFor } from '../seed/demoAccounts';
import { positionDefinition } from '../seed/positions';
import { chapterName, msg, personRef, validateInput } from '../helpers';
import { dateText, permissionLabel, roleLabel, scopeLabel } from '../services/labels';
import { notifyUsers } from '../services/notify';
import { applyRegistryRole } from '../services/roles';

/**
 * Roles, special (time-boxed) permissions and position-to-role mappings — emulated FastAPI
 * endpoints with escalation prevention (checkAssignRole / canCreateSpecialAssignment), audit
 * entries and notifications to the affected member.
 */

const DENIAL_REASON: Record<AssignRoleDenial, ForbiddenReason> = {
  missing_permission: 'permission_denied',
  scope_not_covered: 'permission_denied',
  scope_not_allowed_for_role: 'role_escalation',
  escalation: 'role_escalation',
  self_assignment: 'self_action',
  target_outranks: 'role_escalation',
};

function memberInRoleScope(subject: Subject, userId: ID): boolean {
  const member = db.get('members', userId);
  if (!member) return false;
  const target = { chapterId: member.chapterId };
  return can(subject, 'role.read', target) || can(subject, 'member.access.manage', target);
}

/** Who ended each role and why, read back from the audit entry the end wrote. */
function endedDetails(): Map<ID, { actorId: ID | null; reason: string | null }> {
  const out = new Map<ID, { actorId: ID | null; reason: string | null }>();
  for (const entry of db.find('auditLog', (e) => e.action === 'role.removed')) {
    const assignmentId = entry.metadata.assignmentId;
    if (typeof assignmentId !== 'string') continue;
    const params = entry.summary.kind === 'key' ? entry.summary.params : undefined;
    const reason = params?.reason;
    out.set(assignmentId, {
      actorId: entry.actorId,
      reason: typeof reason === 'string' ? reason : null,
    });
  }
  return out;
}

function grantsAdministration(role: Role): boolean {
  return ROLE_DEFINITIONS[role].grants.some(
    (g) =>
      g.permission === 'system.manage' || (g.permission === 'role.assign' && g.scope === 'system'),
  );
}

/** True when no other active account holds a role that administers the system. */
function isLastAdministrator(assignment: RoleAssignment): boolean {
  if (!grantsAdministration(assignment.role)) return false;
  return !db
    .list('roleAssignments')
    .some(
      (a) =>
        a.id !== assignment.id &&
        a.endedAt === null &&
        grantsAdministration(a.role) &&
        db.get('users', a.userId)?.status === 'active',
    );
}

function assertScopeChaptersExist(scope: Scope, field: string): void {
  if ((scope.chapterIds ?? []).some((id) => !db.get('chapters', id))) {
    throw new ValidationError({ [field]: 'messages.validation.unknownChapter' });
  }
}

function auditMapping(
  subject: Subject,
  action: 'mapping.created' | 'mapping.updated' | 'mapping.deleted',
  mapping: PositionRoleMapping,
): void {
  const key =
    action === 'mapping.created'
      ? 'mappingCreated'
      : action === 'mapping.updated'
        ? 'mappingUpdated'
        : 'mappingDeleted';
  appendAudit(subject, {
    action,
    entityType: 'position_mapping',
    entityId: mapping.id,
    chapterId: null,
    summary: msg(
      `messages.audit.${key}`,
      action === 'mapping.deleted'
        ? { position: mapping.positionCode }
        : { position: mapping.positionCode, role: mapping.role ?? '' },
    ),
    metadata: {
      positionCode: mapping.positionCode,
      role: mapping.role,
      scopeLevel: mapping.scopeLevel,
      active: mapping.active,
    },
  });
}

function assertNoDuplicateMapping(
  code: string,
  priority: number,
  active: boolean,
  exceptId: ID | null,
): void {
  if (!active) return;
  const clash = db.find(
    'positionMappings',
    (m) => m.active && m.positionCode === code && m.priority === priority && m.id !== exceptId,
  );
  if (clash.length > 0) throw new ConflictError('admin.errors.mappingDuplicate');
}

function assertManagesMappings(subject: Subject): void {
  if (!canManageMappings(subject)) {
    throw new ForbiddenError('permission_denied', 'role.mapping.manage');
  }
}

const POSITION_CODE_RE = /^[A-Z][A-Z0-9_]{1,63}$/;

interface RegistryHolder {
  person: RegistryPersonRecord;
  /** The chapter the registry chapter code stands for (null when the code is unknown). */
  chapterId: ID | null;
}

/** Active registry people (what the last applied import said), in chapters the caller may read. */
function visibleRegistryHolders(subject: Subject): RegistryHolder[] {
  const holders: RegistryHolder[] = [];
  for (const person of db.list('registryPeople')) {
    if (person.registryStatus !== 'active' || !person.positionCode) continue;
    const chapterId = db.get('registryChapterCodes', person.chapterCode)?.chapterId ?? null;
    if (!chapterId || !can(subject, 'role.read', { chapterId })) continue;
    holders.push({ person, chapterId });
  }
  return holders.sort((a, b) => a.person.demId.localeCompare(b.person.demId));
}

function positionLevelOf(code: string): PositionLevel {
  return positionDefinition(code)?.level ?? (code.startsWith('NAT_') ? 'national' : 'chapter');
}

function newMappingId(code: string): ID {
  const base = mappingIdFor(code);
  if (!db.get('positionMappings', base)) return base;
  let n = 2;
  while (db.get('positionMappings', `${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}

export function createMockRoleRepository(): RoleRepository {
  return {
    listRoleDefinitions: () =>
      mockCall(() => {
        requireSubject();
        return listRoleDefinitions();
      }),

    listAssignments: (query = {}) =>
      mockCall((): RoleAssignmentView[] => {
        const subject = requireSubject();
        assertCan(subject, 'role.read');
        const ended = query.includeEnded ? endedDetails() : null;
        return db
          .list('roleAssignments')
          .filter((a) => {
            const member = db.get('members', a.userId);
            if (!member) return false;
            const own = a.userId === subject.userId;
            if (!own && !can(subject, 'role.read', { chapterId: member.chapterId })) return false;
            if (a.endedAt !== null && !query.includeEnded) return false;
            if (query.userId && a.userId !== query.userId) return false;
            if (query.role && query.role !== 'all' && a.role !== query.role) return false;
            if (query.chapterId && member.chapterId !== query.chapterId) return false;
            return true;
          })
          .sort((a, b) => b.assignedAt.localeCompare(a.assignedAt) || a.id.localeCompare(b.id))
          .map((a): RoleAssignmentView => {
            const detail = ended?.get(a.id);
            return {
              ...a,
              member: personRef(a.userId),
              memberChapterId: db.get('members', a.userId)?.chapterId ?? null,
              endedBy: a.endedAt !== null && detail?.actorId ? personRef(detail.actorId) : null,
              endedReason: a.endedAt !== null ? (detail?.reason ?? null) : null,
            };
          });
      }),

    assignRole: (input) =>
      mockCall((): RoleAssignment => {
        const subject = requireSubject();
        const data = validateInput(roleAssignmentInputSchema, input);
        assertScopeChaptersExist(data.scope, 'scope.chapterIds');
        const member = db.get('members', data.userId);
        if (!member || !memberInRoleScope(subject, data.userId)) {
          throw new NotFoundError('member', data.userId);
        }
        // Only an active, non-parent account takes a role (as `assign_role`).
        if (db.get('users', data.userId)?.status !== 'active' || member.memberType === 'parent') {
          throw new ForbiddenError('invalid_transition');
        }
        const current = assignmentsFor(data.userId);
        const check = checkAssignRole(subject, data.role, data.scope, {
          userId: data.userId,
          currentRoles: current.map((a) => a.role),
        });
        if (!check.allowed) {
          throw new ForbiddenError(
            DENIAL_REASON[check.reason ?? 'missing_permission'],
            'role.assign',
          );
        }
        // One open manual row per role; a mapping row of the same role may stand beside it.
        if (current.some((a) => a.role === data.role && a.source === 'manual')) {
          throw new ConflictError('admin.errors.roleAlreadyHeld');
        }
        const assignment: RoleAssignment = {
          id: createId('ra'),
          userId: data.userId,
          role: data.role,
          scope: data.scope,
          source: 'manual',
          mappingId: null,
          assignedBy: subject.userId,
          assignedAt: clock.nowIso(),
          reason: data.reason,
          endedAt: null,
        };
        db.transaction(() => {
          db.upsert('roleAssignments', assignment);
          appendAudit(subject, {
            action: 'role.assigned',
            entityType: 'role_assignment',
            entityId: data.userId,
            chapterId: member.chapterId,
            summary: msg('messages.audit.roleAssigned', {
              name: member.displayName,
              role: roleLabel(data.role),
              scope: scopeLabel(data.scope, chapterName),
              reason: data.reason,
            }),
            metadata: {
              assignmentId: assignment.id,
              role: data.role,
              scopeLevel: data.scope.level,
              source: 'manual',
              ...(data.scope.chapterIds?.length ? { chapterIds: [...data.scope.chapterIds] } : {}),
            },
          });
          notifyUsers([data.userId], {
            category: 'chapter',
            title: msg('messages.notifications.roleChanged.title'),
            body: msg('messages.notifications.roleChanged.body', {
              role: roleLabel(data.role),
              scope: scopeLabel(data.scope, chapterName),
            }),
            link: null,
            actorId: subject.userId,
          });
        });
        return assignment;
      }),

    removeRole: (input) =>
      mockCall((): RoleAssignment => {
        const subject = requireSubject();
        const data = validateInput(roleRemovalInputSchema, input);
        const assignment = db.get('roleAssignments', data.assignmentId);
        if (
          !assignment ||
          assignment.endedAt !== null ||
          !memberInRoleScope(subject, assignment.userId)
        ) {
          throw new NotFoundError('role_assignment', data.assignmentId);
        }
        // A role from a position mapping changes with the position or the mapping, not by hand; an
        // office role (M2e) ends only through the office (SQL end_role refuses both the same way).
        if (assignment.source === 'mapping' || assignment.source === 'office')
          throw new ForbiddenError('invalid_transition');
        const check = checkAssignRole(subject, assignment.role, assignment.scope, {
          userId: assignment.userId,
          currentRoles: assignmentsFor(assignment.userId)
            .filter((a) => a.id !== assignment.id)
            .map((a) => a.role),
        });
        // Same order as end_role: only a self-assignment denial reports lastAdmin ahead of the denial.
        if (check.reason === 'self_assignment' && isLastAdministrator(assignment)) {
          throw new ConflictError('dbCore.errors.lastAdmin');
        }
        if (!check.allowed) {
          throw new ForbiddenError(
            DENIAL_REASON[check.reason ?? 'missing_permission'],
            'role.assign',
          );
        }
        if (isLastAdministrator(assignment)) throw new ConflictError('dbCore.errors.lastAdmin');
        const member = db.require('members', assignment.userId, 'member');
        const ended: RoleAssignment = { ...assignment, endedAt: clock.nowIso() };
        db.transaction(() => {
          db.upsert('roleAssignments', ended);
          appendAudit(subject, {
            action: 'role.removed',
            entityType: 'role_assignment',
            entityId: assignment.userId,
            chapterId: member.chapterId,
            summary: msg('messages.audit.roleRemoved', {
              name: member.displayName,
              role: roleLabel(assignment.role),
              scope: scopeLabel(assignment.scope, chapterName),
              reason: data.reason,
            }),
            metadata: {
              assignmentId: assignment.id,
              role: assignment.role,
              scopeLevel: assignment.scope.level,
              source: assignment.source,
              ...(assignment.scope.chapterIds?.length
                ? { chapterIds: [...assignment.scope.chapterIds] }
                : {}),
            },
          });
          notifyUsers([assignment.userId], {
            category: 'chapter',
            title: msg('messages.notifications.roleRemoved.title'),
            body: msg('messages.notifications.roleRemoved.body', {
              role: roleLabel(assignment.role),
              scope: scopeLabel(assignment.scope, chapterName),
            }),
            link: null,
            actorId: subject.userId,
          });
        });
        return ended;
      }),

    listSpecialAssignments: (query = {}) =>
      mockCall((): SpecialAssignmentView[] => {
        const subject = requireSubject();
        assertCan(subject, 'role.read');
        const now = clock.now();
        return db
          .list('specialAssignments')
          .filter((sa) => memberInRoleScope(subject, sa.userId))
          .filter((sa) => !query.userId || sa.userId === query.userId)
          .filter((sa) => {
            if (query.includeInactive) return true;
            const state = specialAssignmentState(sa, now);
            return state === 'active' || state === 'scheduled';
          })
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
          .map((sa): SpecialAssignmentView => ({
            ...sa,
            member: personRef(sa.userId),
            memberChapterId: db.get('members', sa.userId)?.chapterId ?? null,
            state: specialAssignmentState(sa, now),
          }));
      }),

    createSpecialAssignment: (input) =>
      mockCall((): SpecialAssignment => {
        const subject = requireSubject();
        // Order as `create_special_assignment`: the reason, then the allowlist, then the rest.
        validateInput(revokeSpecialAssignmentSchema, { reason: input.reason });
        if (PERMISSIONS.includes(input.permission) && !isSpecialAssignable(input.permission)) {
          throw new ForbiddenError('permission_denied', input.permission);
        }
        const data = validateInput(specialAssignmentInputSchema, input);
        if (
          !PERMISSION_CATALOGUE[data.permission].scopeLevels.includes(data.scope.level) ||
          (data.scope.level === 'multi_chapter' && (data.scope.chapterIds?.length ?? 0) < 2)
        ) {
          throw new ValidationError({ scope: 'dbCore.errors.invalidScope' });
        }
        assertScopeChaptersExist(data.scope, 'scope.chapterIds');
        if (Date.parse(data.endsAt) <= clock.now().getTime()) {
          throw new ValidationError({ endsAt: 'dbCore.errors.invalidDuration' });
        }
        const member = db.get('members', data.userId);
        if (!member || !memberInRoleScope(subject, data.userId)) {
          throw new NotFoundError('member', data.userId);
        }
        if (db.get('users', data.userId)?.status !== 'active') {
          throw new NotFoundError('member', data.userId);
        }
        if (member.memberType === 'parent') throw new ForbiddenError('invalid_transition');
        if (data.userId === subject.userId)
          throw new ForbiddenError('self_action', data.permission);
        if (!canCreateSpecialAssignment(subject, data.permission, data.scope, data.userId)) {
          throw new ForbiddenError('permission_denied', data.permission);
        }
        const approver = db.get('users', data.approverId);
        if (
          !approver ||
          approver.status !== 'active' ||
          !db.get('members', data.approverId) ||
          data.approverId === subject.userId
        ) {
          throw new ValidationError({ approverId: 'admin.errors.invalidApprover' });
        }
        const assignment: SpecialAssignment = {
          id: createId('sa'),
          userId: data.userId,
          permission: data.permission,
          scope: data.scope,
          startsAt: data.startsAt,
          endsAt: data.endsAt,
          reason: data.reason,
          approverId: data.approverId,
          createdBy: subject.userId,
          createdAt: clock.nowIso(),
          revokedAt: null,
          revokedBy: null,
          revokeReason: null,
        };
        db.transaction(() => {
          db.upsert('specialAssignments', assignment);
          appendAudit(subject, {
            action: 'special_assignment.created',
            entityType: 'special_assignment',
            entityId: data.userId,
            chapterId: member.chapterId,
            summary: msg('messages.audit.specialAssignmentCreated', {
              name: member.displayName,
              permission: permissionLabel(data.permission),
              end: dateText(data.endsAt),
            }),
            metadata: {
              assignmentId: assignment.id,
              permission: data.permission,
              scopeLevel: data.scope.level,
              approverId: data.approverId,
            },
          });
          notifyUsers([data.userId], {
            category: 'chapter',
            title: msg('messages.notifications.specialAssignmentGranted.title'),
            body: msg('messages.notifications.specialAssignmentGranted.body', {
              permission: permissionLabel(data.permission),
              start: dateText(data.startsAt),
              end: dateText(data.endsAt),
            }),
            link: null,
            actorId: subject.userId,
          });
        });
        return assignment;
      }),

    revokeSpecialAssignment: (id, reason) =>
      mockCall((): SpecialAssignment => {
        const subject = requireSubject();
        const data = validateInput(revokeSpecialAssignmentSchema, { reason });
        const assignment = db.get('specialAssignments', id);
        if (!assignment || !memberInRoleScope(subject, assignment.userId)) {
          throw new NotFoundError('special_assignment', id);
        }
        if (assignment.revokedAt) throw new ForbiddenError('invalid_transition');
        if (!canRevokeSpecialAssignment(subject, assignment)) {
          throw new ForbiddenError('permission_denied', 'role.assign');
        }
        const revoked: SpecialAssignment = {
          ...assignment,
          revokedAt: clock.nowIso(),
          revokedBy: subject.userId,
          revokeReason: data.reason,
        };
        const member = db.require('members', assignment.userId, 'member');
        db.transaction(() => {
          db.upsert('specialAssignments', revoked);
          appendAudit(subject, {
            action: 'special_assignment.revoked',
            entityType: 'special_assignment',
            entityId: assignment.userId,
            chapterId: member.chapterId,
            summary: msg('messages.audit.specialAssignmentRevoked', {
              name: member.displayName,
              permission: permissionLabel(assignment.permission),
              reason: data.reason,
            }),
            metadata: { assignmentId: assignment.id, permission: assignment.permission },
          });
          notifyUsers([assignment.userId], {
            category: 'chapter',
            title: msg('messages.notifications.specialAssignmentRevoked.title'),
            body: msg('messages.notifications.specialAssignmentRevoked.body', {
              permission: permissionLabel(assignment.permission),
              reason: data.reason,
            }),
            link: null,
            actorId: subject.userId,
          });
        });
        return revoked;
      }),

    listMappings: () =>
      mockCall((): PositionRoleMapping[] => {
        const subject = requireSubject();
        assertCan(subject, 'role.read');
        return db
          .list('positionMappings')
          .sort(
            (a, b) =>
              a.positionCode.localeCompare(b.positionCode) ||
              b.priority - a.priority ||
              a.id.localeCompare(b.id),
          );
      }),

    createMapping: (input) =>
      mockCall((): PositionRoleMapping => {
        const subject = requireSubject();
        assertManagesMappings(subject);
        const data = validateInput(positionMappingInputSchema, input);
        assertNoDuplicateMapping(data.positionCode, data.priority, data.active, null);
        const mapping: PositionRoleMapping = {
          id: newMappingId(data.positionCode),
          ...data,
          updatedAt: clock.nowIso(),
          updatedBy: subject.userId,
        };
        db.transaction(() => {
          db.upsert('positionMappings', mapping);
          auditMapping(subject, 'mapping.created', mapping);
        });
        return mapping;
      }),

    updateMapping: (id, input) =>
      mockCall((): PositionRoleMapping => {
        const subject = requireSubject();
        assertManagesMappings(subject);
        const existing = db.get('positionMappings', id);
        if (!existing) throw new NotFoundError('position_mapping', id);
        const data = validateInput(positionMappingInputSchema, input);
        assertNoDuplicateMapping(data.positionCode, data.priority, data.active, id);
        const mapping: PositionRoleMapping = {
          ...existing,
          ...data,
          updatedAt: clock.nowIso(),
          updatedBy: subject.userId,
        };
        db.transaction(() => {
          db.upsert('positionMappings', mapping);
          auditMapping(subject, 'mapping.updated', mapping);
        });
        return mapping;
      }),

    deleteMapping: (id) =>
      mockCall(() => {
        const subject = requireSubject();
        assertManagesMappings(subject);
        const existing = db.get('positionMappings', id);
        if (!existing) throw new NotFoundError('position_mapping', id);
        // Any role assignment that refers to the mapping blocks the delete, ended ones too.
        if (db.count('roleAssignments', (a) => a.mappingId === id) > 0) {
          throw new ConflictError('admin.errors.mappingInUse');
        }
        db.transaction(() => {
          db.remove('positionMappings', id);
          auditMapping(subject, 'mapping.deleted', existing);
        });
      }),

    previewMapping: (positionCode) =>
      mockCall((): MappingPreview => {
        const subject = requireSubject();
        assertCan(subject, 'role.read');
        const code = positionCode.trim().toUpperCase();
        const holders = visibleRegistryHolders(subject).filter(
          (h) => h.person.positionCode === code,
        );
        const matched = findMappingForPosition(code, db.list('positionMappings'));
        const example = holders[0];
        let exampleScope: Scope | null = null;
        if (matched?.role) {
          exampleScope =
            matched.scopeLevel === 'chapter' || matched.scopeLevel === 'multi_chapter'
              ? example?.chapterId
                ? { level: matched.scopeLevel, chapterIds: [example.chapterId] }
                : null
              : scopeForMapping(matched.scopeLevel, null, subject.homeChapterId);
        }
        return {
          positionCode: code,
          matchedMapping: matched,
          role: matched?.role ?? null,
          scopeLevel: matched?.role ? matched.scopeLevel : null,
          exampleScope,
          affectedMemberCount: holders.length,
        };
      }),

    listImportedPositions: () =>
      mockCall((): ImportedPositionSummary[] => {
        const subject = requireSubject();
        assertCan(subject, 'role.read');
        const mappings = db.list('positionMappings');
        const visible = visibleRegistryHolders(subject);
        const byCode = new Map<string, ImportedPositionSummary>();
        // Every code of an active registry person is listed, also when the caller sees no holder.
        for (const person of db.list('registryPeople')) {
          const code = person.positionCode;
          if (person.registryStatus !== 'active' || !code || byCode.has(code)) continue;
          const definition = positionDefinition(code);
          byCode.set(code, {
            code,
            title: {
              en: person.positionTitleEn ?? definition?.title.en ?? code,
              bg: person.positionTitleBg ?? definition?.title.bg ?? code,
            },
            level: positionLevelOf(code),
            memberCount: 0,
            mappingId: findMappingForPosition(code, mappings)?.id ?? null,
          });
        }
        for (const { person } of visible) {
          const entry = person.positionCode ? byCode.get(person.positionCode) : undefined;
          if (!entry) continue;
          entry.memberCount += 1;
          if (positionLevelOf(entry.code) === 'chapter') entry.level = 'chapter';
        }
        return [...byCode.values()].sort((a, b) => a.code.localeCompare(b.code));
      }),

    reapplyMappings: (positionCode) =>
      mockCall((): { changed: number } => {
        const subject = requireSubject();
        assertManagesMappings(subject);
        if (!can(subject, 'integration.manage')) {
          throw new ForbiddenError('permission_denied', 'integration.manage');
        }
        let code: string | null = null;
        if (positionCode !== undefined) {
          code = positionCode.trim().toUpperCase();
          if (!POSITION_CODE_RE.test(code)) {
            throw new ValidationError({ positionCode: 'messages.validation.positionCodeFormat' });
          }
        }
        const at = clock.nowIso();
        let changed = 0;
        db.transaction(() => {
          const people = db
            .list('registryPeople')
            .filter((person) => code === null || person.positionCode === code)
            .sort((a, b) => a.demId.localeCompare(b.demId));
          for (const person of people) {
            const member = db.find('members', (m) => m.demId === person.demId)[0];
            if (!member) continue;
            const { change } = applyRegistryRole(member.userId, { at, actor: subject });
            if (!change) continue;
            changed += 1;
            auditRoleChange(subject, change);
            notifyUsers([change.userId], {
              category: 'chapter',
              title: msg('messages.notifications.roleChanged.title'),
              body: msg('messages.notifications.roleChanged.body', {
                role: roleLabel(change.toRole),
                scope: change.scope ? scopeLabel(change.scope, chapterName) : '',
              }),
              link: null,
              actorId: subject.userId,
            });
          }
        });
        return { changed };
      }),
  };
}
