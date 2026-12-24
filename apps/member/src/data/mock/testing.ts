import { DEMO_USER_IDS } from '@/data/mock/seed/demoAccounts';
import { db } from '@/data/store';
import type {
  AuditAction,
  DemoPersonaId,
  ID,
  MemberType,
  Notification,
  RoleAssignment,
  Session,
  SpecialAssignment,
  SubjectRole,
} from '@/domain';
import { clock } from '@/lib/clock';
import { createId } from '@/lib/ids';

import { startSessionForUser } from './repositories/authRepository';
import { runSeniorTransition } from './services/seniorTransition';

/**
 * Test-only helpers for the mock backend (imported by *.test.ts files only — never by app code).
 * The vitest setup re-seeds the store after every test.
 */

/** Signs in the demo account of `persona` (optionally acting as another persona). */
export function signInAs(persona: DemoPersonaId, actAs: DemoPersonaId | null = null): Session {
  return startSessionForUser(DEMO_USER_IDS[persona], actAs);
}

/** Signs in any seeded user by id (e.g. a non-demo officer of another chapter). */
export function signInAsUser(userId: ID): Session {
  return startSessionForUser(userId);
}

export interface CustomGrants {
  /** Demo persona whose seeded user is reused (default 'active_member'). */
  base?: DemoPersonaId;
  /** Replaces every role assignment of the base user. Omit to leave them as seeded. */
  roles?: SubjectRole[];
  /** Replaces every special assignment of the base user. Omit to leave them as seeded. */
  specialAssignments?: SpecialAssignment[];
  /** Replaces the base user's member type. */
  memberType?: MemberType;
}

/**
 * Signs in the base persona's user after replacing its role and special-assignment rows in the
 * store (ended rows removed, new rows get fresh ids) and, when given, its member type.
 * Use it for "a subject with only X"; `buildSubject` is for pure policy tests only.
 */
export function signInAsCustom({
  base = 'active_member',
  roles,
  specialAssignments,
  memberType,
}: CustomGrants = {}): Session {
  const userId = DEMO_USER_IDS[base];
  const now = clock.nowIso();
  db.transaction(() => {
    if (roles) {
      for (const row of db.find('roleAssignments', (a) => a.userId === userId)) {
        db.remove('roleAssignments', row.id);
      }
      for (const { role, scope } of roles) {
        const row: RoleAssignment = {
          id: createId('ra'),
          userId,
          role,
          scope,
          source: 'manual',
          mappingId: null,
          assignedBy: null,
          assignedAt: now,
          reason: null,
          endedAt: null,
        };
        db.upsert('roleAssignments', row);
      }
    }
    if (specialAssignments) {
      for (const row of db.find('specialAssignments', (a) => a.userId === userId)) {
        db.remove('specialAssignments', row.id);
      }
      for (const given of specialAssignments) {
        db.upsert('specialAssignments', { ...given, id: createId('sa'), userId });
      }
    }
    if (memberType) db.update('members', userId, { memberType });
  });
  return signInAs(base);
}

export function notificationsOf(userId: ID): Notification[] {
  return db
    .find('notifications', (n) => n.userId === userId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
}

/** Audit entries for an action (and optionally an entity), newest first. */
export function auditEntries(action: AuditAction, entityId?: ID) {
  return db
    .find('auditLog', (e) => e.action === action && (!entityId || e.entityId === entityId))
    .sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id));
}

/**
 * Runs the senior job as if `now` were today (the scheduled job of R2, M2d.9 in production):
 * every active member aged 21 or more on that Sofia date becomes a senior. Returns the counts.
 */
export function advanceSeniorTransition(now: Date) {
  return runSeniorTransition(now);
}

export { setMockEuropeCoordinatorEmail } from './services/settings';
