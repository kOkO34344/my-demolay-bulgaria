import { db, type MemberRecord } from '@/data/store';
import type { ID, SignupRequest } from '@/domain';
import { ageOn } from '@/domain/rules';
import { needsParentConsent } from '@/domain/rules/people';
import type { MinorReviewItem, MinorReviewStatus } from '@/domain/types/people';
import { clock } from '@/lib/clock';

import { domainOf } from './claims';

/**
 * The parent account linked to a child: by a `linkedMemberIds` entry (an administrator's link), or through the child's
 * `minor_claim` invitation (the address the child typed). This is the trusted linkage of
 * `internal.minor_parent_trusted_of`. The mock has no counterpart of the unverified rank 3 (a parent's own
 * `childDemId`), so a pending parent can never reach a child through a DeM ID they typed.
 */
export function parentOfChild(childId: ID): MemberRecord | undefined {
  const linked = db.find(
    'members',
    (m) => m.memberType === 'parent' && m.linkedMemberIds.includes(childId),
  )[0];
  if (linked) return linked;
  const invitation = db.find(
    'invitations',
    (i) =>
      i.kind === 'minor_claim' &&
      i.childUserId === childId &&
      i.status === 'accepted' &&
      i.acceptedUserId !== null,
  )[0];
  return invitation?.acceptedUserId ? db.get('members', invitation.acceptedUserId) : undefined;
}

/**
 * A pending parent whose child under 14 is still pending may hold a restricted session: the parent
 * screen is where the consent is given (M2d.8). Mirrors `internal.pending_parent_awaiting_consent`.
 * Any other pending account stays refused.
 */
export function pendingParentAwaitsConsent(userId: ID): boolean {
  const user = db.get('users', userId);
  const member = db.get('members', userId);
  if (user?.status !== 'pending' || member?.memberType !== 'parent') return false;
  const now = clock.now();
  return (
    db.find('members', (child) => {
      if (child.memberType === 'parent' || db.get('users', child.userId)?.status !== 'pending') {
        return false;
      }
      return (
        needsParentConsent(child.private.birthDate, now) &&
        parentOfChild(child.userId)?.userId === userId
      );
    }).length > 0
  );
}

/** The three consents of an under-14 exist, given by a parent. */
export function parentConsentGiven(child: MemberRecord): boolean {
  return child.private.consents.some((c) => !!c.givenByUserId);
}

export function reviewItemOf(
  child: MemberRecord,
  request: SignupRequest,
  status?: MinorReviewStatus,
): MinorReviewItem {
  const now = clock.now();
  const parent = parentOfChild(child.userId);
  const under14 = needsParentConsent(child.private.birthDate, now);
  const consent = parentConsentGiven(child);
  const derived: MinorReviewStatus = !parent
    ? 'waiting_parent'
    : under14 && !consent
      ? 'waiting_consent'
      : 'ready';
  return {
    childId: child.userId,
    childName: child.displayName,
    childChapterId: child.chapterId,
    childAge: ageOn(child.private.birthDate, now),
    parentId: parent?.userId ?? null,
    parentName: parent?.displayName ?? null,
    parentChapterId: parent?.chapterId ?? null,
    parentAccountExists: !!parent,
    parentConsentGiven: consent,
    parentEmailDomain: request.parentEmail ? domainOf(request.parentEmail) : null,
    status: status ?? derived,
    submittedAt: request.submittedAt,
  };
}

/** Ends a pending signup the way a verifier's rejection does: the account and its personal data go. */
export function eraseSignup(userId: ID): void {
  // The person record survives a rejected claim and becomes claimable again.
  for (const person of db.find('personRecords', (p) => p.claimedUserId === userId)) {
    db.upsert('personRecords', {
      ...person,
      claimedUserId: null,
      claimedAt: null,
      updatedAt: clock.nowIso(),
    });
  }
  db.remove('signupRequests', userId);
  db.remove('credentials', userId);
  db.remove('members', userId);
  db.remove('users', userId);
  for (const notification of db.find('notifications', (n) => n.userId === userId)) {
    db.remove('notifications', notification.id);
  }
}
