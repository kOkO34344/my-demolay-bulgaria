import { ConflictError } from '@/data/errors';
import { appendAudit, db, type MemberRecord } from '@/data/store';
import type { ID, Subject } from '@/domain';
import { toSofiaDateKey } from '@/i18n/format';
import { clock } from '@/lib/clock';
import { paths } from '@/lib/routes';

import { isInactiveStatus } from '@/domain/rules/people';

import { msg } from '../helpers';
import { notifyUsers } from './notify';
import { personOfUser } from './people';

/**
 * Account lifecycle shared by the verification queue and pre-approved invitations
 * (mock equivalent of the backend's account service).
 */

/** A verified member (not a parent, not a pending signup) holding this DeM ID. */
export function memberWithDemId(demId: string, exceptUserId: ID): MemberRecord | undefined {
  return db.find(
    'members',
    (m) =>
      m.userId !== exceptUserId &&
      m.memberType !== 'parent' &&
      m.demId?.toUpperCase() === demId.toUpperCase() &&
      db.get('users', m.userId)?.status !== 'pending',
  )[0];
}

/** The member a parent's child DeM ID points to, if any. */
export function childOf(childDemId: string | null, parentUserId: ID): MemberRecord | undefined {
  return childDemId ? memberWithDemId(childDemId, parentUserId) : undefined;
}

export interface ActivationInput {
  member: MemberRecord;
  claimedDemId: string | null;
  childDemId: string | null;
  /** A parent of a minor's claim: the child's account, linked directly (the child may have no DeM ID yet). */
  childUserId?: ID;
  /** Who approved: the verifier, or the inviter of a pre-approved invitation. */
  approver: Subject | null;
  approverId: ID;
  via: 'verification' | 'invitation';
}

/**
 * Opens a pending account: records the DeM ID (or links a parent to the child holding the given
 * DeM ID), settles any signup request, audits and tells the member.
 * @throws ConflictError('signup.errors.childNotFound') for a parent whose child is unknown.
 */
export function activateAccount(input: ActivationInput): void {
  const { member, approver, approverId } = input;
  let linkedMemberIds = member.linkedMemberIds;
  if (member.memberType === 'parent') {
    const childId = input.childUserId ?? childOf(input.childDemId, member.userId)?.userId;
    if (!childId) throw new ConflictError('signup.errors.childNotFound');
    linkedMemberIds = [...new Set([...member.linkedMemberIds, childId])];
  }
  const now = clock.nowIso();
  db.transaction(() => {
    db.update('users', member.userId, { status: 'active' }, 'user');
    db.upsert('members', {
      ...member,
      demId: member.memberType === 'parent' ? null : input.claimedDemId,
      linkedMemberIds,
      joinedAt: toSofiaDateKey(now),
    });
    db.remove('signupRequests', member.userId);
    appendAudit(approver, {
      action: 'account.approved',
      actorId: approverId,
      entityType: 'member',
      entityId: member.userId,
      chapterId: member.chapterId,
      summary: msg('messages.audit.accountApproved', { name: member.displayName }),
      metadata: {
        memberType: member.memberType,
        demId: input.claimedDemId,
        linkedChildIds: linkedMemberIds,
        via: input.via,
      },
    });
    notifyUsers([member.userId], {
      category: 'account',
      title: msg('messages.notifications.accountVerified.title'),
      body: msg('messages.notifications.accountVerified.body'),
      link: { to: paths.home(), entityType: 'member', entityId: member.userId },
      actorId: approverId,
    });
    suspendIfInactiveInRegistry(member);
  });
}

/**
 * `internal.inactive_claim_suspend`: a person the registry lists as inactive is approved like any
 * other, then suspended at once (the existing status that blocks adding events and posting; the
 * member can no longer sign in), with an audit row that says why.
 */
function suspendIfInactiveInRegistry(member: MemberRecord): void {
  const person = personOfUser(member.userId);
  if (!person || !isInactiveStatus(person.diStatus)) return;
  db.update('users', member.userId, { status: 'suspended' }, 'user');
  appendAudit(null, {
    action: 'member.status_changed',
    actorId: null,
    scope: 'self',
    entityType: 'member',
    entityId: member.userId,
    chapterId: member.chapterId,
    summary: msg('messages.audit.memberStatusChanged'),
    metadata: { from: 'active', to: 'suspended', via: 'inactive_in_registry' },
  });
}
