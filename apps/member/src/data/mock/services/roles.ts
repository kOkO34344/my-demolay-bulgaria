import { db, type MemberRecord } from '@/data/store';
import {
  assignmentNeedsUpdate,
  positionAssignmentId,
  resolveMemberRole,
  type RoleResolution,
} from '@/domain/rules/mappings';
import type { ID, ImportedPosition, RoleAssignment, RoleChange, Subject } from '@/domain';
import { identityKey } from '@/domain/rules/registry';
import { paths } from '@/lib/routes';

import { chapterName, msg } from '../helpers';
import { raiseException } from '../registry/exceptions';
import { positionDefinition } from '../seed/positions';

import { roleLabel, scopeLabel } from './labels';
import { notifyUsers } from './notify';

/**
 * Applies the position-to-role mapping rules to one member (used by the demo synchronisation and
 * by resolving an "unmapped position" exception). Only the position-derived assignment
 * (`ra-<userId>-pos`) changes; manual assignments are never touched. When the position maps to
 * "no role" (or the member has no position) the position assignment's term ends. An unmapped
 * position changes nothing — it raises a synchronisation exception instead.
 * Returns the role change, or null when nothing changed.
 */
export function applyMappedRole(
  userId: ID,
  context: { at: string; actor: Subject | null },
): { change: RoleChange | null; resolution: RoleResolution } {
  const member = db.require('members', userId, 'member');
  const id = positionAssignmentId(userId);
  const stored = db.get('roleAssignments', id) ?? null;
  const current = stored && stored.endedAt === null ? stored : null;
  const resolution = resolveMemberRole({
    position: member.importedPosition,
    homeChapterId: member.chapterId,
    mappings: db.list('positionMappings'),
  });

  if (resolution.kind === 'unmapped') return { change: null, resolution };

  if (resolution.kind === 'no_role' || resolution.kind === 'no_position') {
    if (!current) return { change: null, resolution };
    db.upsert('roleAssignments', { ...current, endedAt: context.at });
    const change: RoleChange = {
      userId,
      displayName: member.displayName,
      fromRole: current.role,
      toRole: null,
      scope: null,
      mappingId: resolution.kind === 'no_role' ? resolution.mapping.id : null,
    };
    return { change, resolution };
  }

  if (!assignmentNeedsUpdate(current, resolution.role, resolution.scope, resolution.mapping.id)) {
    return { change: null, resolution };
  }
  const assignment: RoleAssignment = {
    id,
    userId,
    role: resolution.role,
    scope: resolution.scope,
    source: 'mapping',
    mappingId: resolution.mapping.id,
    assignedBy: null,
    assignedAt: context.at,
    reason: null,
    endedAt: null,
  };
  db.upsert('roleAssignments', assignment);
  const change: RoleChange = {
    userId,
    displayName: member.displayName,
    fromRole: current?.role ?? null,
    toRole: resolution.role,
    scope: resolution.scope,
    mappingId: resolution.mapping.id,
  };
  if (change.fromRole !== change.toRole) {
    notifyUsers([userId], {
      category: 'account',
      title: msg('messages.notifications.roleChanged.title'),
      body: msg('messages.notifications.roleChanged.body', {
        role: roleLabel(resolution.role),
        scope: scopeLabel(resolution.scope, chapterName),
      }),
      link: { to: paths.profile(), entityType: 'role_assignment', entityId: assignment.id },
      actorId: context.actor?.userId ?? null,
    });
  }
  return { change, resolution };
}

/** What `applyRegistryRole` did for one member (the order of the checks is the order of the cases). */
export type RegistryRoleOutcome =
  | 'no_position'
  | 'not_eligible'
  | 'identity_mismatch'
  | 'unmapped'
  | 'conflict'
  | 'no_role'
  | 'mapped';

function openPositionAssignment(userId: ID): RoleAssignment | null {
  const stored = db.get('roleAssignments', positionAssignmentId(userId)) ?? null;
  return stored && stored.endedAt === null ? stored : null;
}

/** Ends the member's position-derived role (history is kept); returns the change or null. */
function endMappedRole(member: MemberRecord, at: string, mappingId: ID | null): RoleChange | null {
  const current = openPositionAssignment(member.userId);
  if (!current) return null;
  db.upsert('roleAssignments', { ...current, endedAt: at });
  return {
    userId: member.userId,
    displayName: member.displayName,
    fromRole: current.role,
    toRole: null,
    scope: null,
    mappingId,
  };
}

/**
 * Identity-checked role application from the registry (source: `internal.apply_mapped_role`).
 * Works from `registryPeople`, never from `member.importedPosition`. In this order:
 *  1. no member, no DeM ID or no registry person: `no_position`, nothing changes;
 *  2. member not active, or a parent: `not_eligible` (no exception, no role);
 *  3. no birth date, or the registry person's identity key differs from the key for the English
 *     and for the Bulgarian last name: raises an `identity_mismatch` exception, no role changes
 *     (the only case that raises it);
 *  4. registry status `left` or no position code: `no_position` (the mapped role ends);
 *  5. mapping lookup among the active mappings, best priority first: no mapping at all raises
 *     `unmapped_position`; only inactive mappings mean no role; a chapter-level mapping needs the
 *     position's chapter to be the member's chapter, otherwise a `conflict` exception; a new role
 *     replaces the previous mapped role. Manual assignments are never touched.
 * The old `applyMappedRole` keeps its signature for the callers outside the registry import.
 */
export function applyRegistryRole(
  userId: ID,
  context: { at: string; actor: Subject | null; jobId?: ID | null },
): { change: RoleChange | null; outcome: RegistryRoleOutcome } {
  const jobId = context.jobId ?? null;
  const member = db.get('members', userId);
  const person = member?.demId ? db.get('registryPeople', member.demId) : undefined;
  if (!member || !person) return { change: null, outcome: 'no_position' };

  const user = db.get('users', userId);
  if (!user || user.status !== 'active' || member.memberType === 'parent') {
    return { change: null, outcome: 'not_eligible' };
  }

  const birthDate = member.private.birthDate;
  const salt = db.getMeta('registrySalt');
  const keys = birthDate
    ? [
        identityKey(person.demId, birthDate, member.lastName.en, salt),
        identityKey(person.demId, birthDate, member.lastName.bg, salt),
      ]
    : [];
  if (!birthDate || !keys.includes(person.identityKey)) {
    raiseException({ kind: 'identity_mismatch', externalRef: person.externalRef, jobId });
    return { change: null, outcome: 'identity_mismatch' };
  }

  if (person.registryStatus === 'left' || !person.positionCode) {
    return { change: endMappedRole(member, context.at, null), outcome: 'no_position' };
  }

  const definition = positionDefinition(person.positionCode);
  const level =
    definition?.level ?? (person.positionCode.startsWith('NAT_') ? 'national' : 'chapter');
  const position: ImportedPosition = {
    code: person.positionCode,
    title: {
      en: person.positionTitleEn ?? definition?.title.en ?? person.positionCode,
      bg: person.positionTitleBg ?? definition?.title.bg ?? person.positionCode,
    },
    level,
    chapterId:
      level === 'chapter'
        ? (db.get('registryChapterCodes', person.chapterCode)?.chapterId ?? member.chapterId)
        : null,
    source: 'registry',
    externalId: person.externalRef,
    importedAt: context.at,
    isDemoData: true,
  };
  const mappings = db.list('positionMappings');
  const resolution = resolveMemberRole({
    position,
    homeChapterId: member.chapterId,
    mappings,
  });

  if (resolution.kind === 'unmapped') {
    if (!mappings.some((m) => m.positionCode === person.positionCode)) {
      raiseException({
        kind: 'unmapped_position',
        externalRef: person.externalRef,
        jobId,
        code: person.positionCode,
      });
      return { change: null, outcome: 'unmapped' };
    }
    // Mappings exist but none is active: the office carries no role.
    return { change: endMappedRole(member, context.at, null), outcome: 'no_role' };
  }
  if (resolution.kind === 'no_role') {
    return { change: endMappedRole(member, context.at, resolution.mapping.id), outcome: 'no_role' };
  }
  if (resolution.kind === 'no_position') return { change: null, outcome: 'no_position' };

  if (resolution.mapping.scopeLevel === 'chapter' && position.chapterId !== member.chapterId) {
    raiseException({
      kind: 'conflict',
      externalRef: person.externalRef,
      jobId,
      code: person.chapterCode,
    });
    return { change: null, outcome: 'conflict' };
  }

  const current = openPositionAssignment(userId);
  if (!assignmentNeedsUpdate(current, resolution.role, resolution.scope, resolution.mapping.id)) {
    return { change: null, outcome: 'mapped' };
  }
  const assignment: RoleAssignment = {
    id: positionAssignmentId(userId),
    userId,
    role: resolution.role,
    scope: resolution.scope,
    source: 'mapping',
    mappingId: resolution.mapping.id,
    assignedBy: null,
    assignedAt: context.at,
    reason: null,
    endedAt: null,
  };
  db.upsert('roleAssignments', assignment);
  return {
    change: {
      userId,
      displayName: member.displayName,
      fromRole: current?.role ?? null,
      toRole: resolution.role,
      scope: resolution.scope,
      mappingId: resolution.mapping.id,
    },
    outcome: 'mapped',
  };
}
