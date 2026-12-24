import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '@/data/errors';
import type { LegalRepository } from '@/data/repositories';
import { appendAudit, db, getSessionRecord, mockCall, type MemberRecord } from '@/data/store';
import {
  STALE_CONSENT_KINDS,
  type ConsentKind,
  type ConsentRecord,
  type ConsentStatus,
  type ID,
} from '@/domain';
import { needsParentConsent } from '@/domain/rules/people';
import { clock } from '@/lib/clock';
import { createId } from '@/lib/ids';

import { consentStatusFor, currentConsentVersions } from '../services/consents';
import { parentOfChild } from '../services/minors';
import { auditText } from '../services/people';

/**
 * Accept-again — emulated `consent_status`, `consent_accept_current` and `parent_consent_renew`
 * (M2i.2). The rules, the order of the checks and the error keys repeat the SQL. The mock has no
 * request ids: a repeated call finds nothing stale and writes nothing, which is what a replay does.
 */

/** The caller's member row; a pending or active account for the two writes. */
function callerMember(requireOpenAccount: boolean): MemberRecord {
  const session = getSessionRecord();
  if (!session) throw new UnauthorizedError('not_authenticated');
  const member = db.get('members', session.userId);
  const user = db.get('users', session.userId);
  if (!member || !user) throw new ForbiddenError('permission_denied');
  if (requireOpenAccount && user.status !== 'pending' && user.status !== 'active') {
    throw new ForbiddenError('account_inactive');
  }
  return member;
}

function write(
  member: MemberRecord,
  kinds: ConsentKind[],
  granted: Partial<Record<ConsentKind, boolean>>,
  givenBy: ID | null,
): void {
  const current = currentConsentVersions();
  const now = clock.nowIso();
  const batchId = createId('cb');
  const rows: ConsentRecord[] = kinds.map((kind) => ({
    kind,
    version: current[kind] ?? '',
    acceptedAt: now,
    batchId,
    ...(givenBy ? { givenByUserId: givenBy } : {}),
    ...(granted[kind] === false ? { granted: false } : {}),
  }));
  db.update('members', member.userId, (m) => ({
    ...m,
    private: { ...m.private, consents: [...m.private.consents, ...rows] },
  }));
}

function audit(member: MemberRecord, kinds: ConsentKind[], actorId: ID): void {
  appendAudit(null, {
    action: 'member.consents_reaccepted',
    actorId,
    scope: 'self',
    entityType: 'member',
    entityId: member.userId,
    chapterId: member.chapterId,
    summary: auditText('Accepted the current legal documents', 'Приети текущите правни документи'),
    metadata: { kinds },
  });
}

export function createMockLegalRepository(): LegalRepository {
  return {
    consentStatus: () => mockCall(() => consentStatusFor(callerMember(false))),

    acceptCurrent: (input) =>
      mockCall((): ConsentStatus => {
        const member = callerMember(true);
        const kinds = input.kinds ?? [];
        const photo = input.photo;
        if (
          (input.kinds === undefined && photo === undefined) ||
          kinds.some((kind) => !(STALE_CONSENT_KINDS as readonly string[]).includes(kind))
        ) {
          throw new ValidationError({ kinds: 'dbCore.errors.invalidInput' });
        }
        if (needsParentConsent(member.private.birthDate, clock.now())) {
          throw new ConflictError('legalDb.errors.parentMustAccept');
        }
        const status = consentStatusFor(member);
        if (status.stale.some((kind) => !kinds.includes(kind))) {
          throw new ValidationError({ kinds: 'legalDb.errors.allRequired' });
        }
        const written: ConsentKind[] = [...status.stale];
        const granted: Partial<Record<ConsentKind, boolean>> = {};
        if (photo !== undefined) {
          written.push('photo');
          granted.photo = photo;
        }
        if (written.length > 0) {
          db.transaction(() => {
            write(member, written, granted, null);
            audit(member, written, member.userId);
          });
        }
        return consentStatusFor(db.require('members', member.userId, 'member'));
      }),

    parentRenew: (input) =>
      mockCall(() => {
        const parent = callerMember(true);
        if (parent.memberType !== 'parent') throw new ForbiddenError('permission_denied');
        const child = db.get('members', input.childId);
        const childUser = db.get('users', input.childId);
        if (
          !child ||
          !childUser ||
          child.memberType === 'parent' ||
          (childUser.status !== 'pending' && childUser.status !== 'active') ||
          parentOfChild(input.childId)?.userId !== parent.userId
        ) {
          throw new NotFoundError('member', input.childId);
        }
        if (!needsParentConsent(child.private.birthDate, clock.now())) {
          throw new ConflictError('peopleDb.errors.childGivesOwnConsent');
        }
        const status = consentStatusFor(child);
        if (status.stale.length === 0) throw new ConflictError('legalDb.errors.nothingToRenew');
        const written: ConsentKind[] = [...status.stale];
        const granted: Partial<Record<ConsentKind, boolean>> = {};
        if (input.photo !== undefined) {
          written.push('photo');
          granted.photo = input.photo;
        }
        db.transaction(() => {
          write(child, written, granted, parent.userId);
          audit(child, written, parent.userId);
        });
        return {
          childId: input.childId,
          status: consentStatusFor(db.require('members', input.childId, 'member')),
        };
      }),
  };
}
