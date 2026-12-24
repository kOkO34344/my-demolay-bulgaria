import { can, canVerifyAccount } from '@/auth/policy';
import { ConflictError, ForbiddenError, NotFoundError, UnauthorizedError } from '@/data/errors';
import type { MinorRepository } from '@/data/repositories';
import {
  appendAudit,
  db,
  getSessionRecord,
  mockCall,
  requireSubject,
  type MemberRecord,
} from '@/data/store';
import {
  CONSENT_KINDS,
  type ConsentRecord,
  type ID,
  type SignupRequest,
  type Subject,
} from '@/domain';
import { isMinor, needsParentConsent } from '@/domain/rules/people';
import { minorDecisionSchema } from '@/domain/schemas/people';
import type { MinorReviewItem } from '@/domain/types/people';
import { clock } from '@/lib/clock';
import { createId } from '@/lib/ids';

import { validateInput } from '../helpers';
import { activateAccount } from '../services/accounts';
import { eraseSignup, parentOfChild, reviewItemOf } from '../services/minors';
import { currentConsentVersions } from '../services/consents';
import { auditText } from '../services/people';

/**
 * Review of a minor and the parent together — emulated `minor_review_list`,
 * `minor_review_decide`, `parent_link_add` and `parent_consent_give`. Needs `account.verify`
 * over **both** chapters; the list shows ages as numbers and the parent's email domain only.
 */

interface PendingChild {
  member: MemberRecord;
  request: SignupRequest;
}

/**
 * A pending minor: one who named a parent address, or a self-signup minor (SQL: any pending member under 18). The
 * review list and `pendingChild` use the same test. The verification queue keeps these members in view (with the
 * reason) but refuses to approve them: `verification_decide` raises `peopleDb.errors.minorNeedsReview`.
 */
function isPendingMinorRequest(request: SignupRequest, member: MemberRecord): boolean {
  return !!request.parentEmail || isMinor(member.private.birthDate, clock.now());
}

function pendingChild(subject: Subject, childId: ID): PendingChild {
  const member = db.get('members', childId);
  const request = db.get('signupRequests', childId);
  if (
    !member ||
    !request ||
    member.memberType === 'parent' ||
    !isPendingMinorRequest(request, member) ||
    db.get('users', childId)?.status !== 'pending' ||
    !canVerifyAccount(subject, member)
  ) {
    throw new NotFoundError('member', childId);
  }
  return { member, request };
}

/** The signed-in parent: a pending parent may act here too (their account opens with the child's). */
function parentActor(): MemberRecord {
  const record = getSessionRecord();
  if (!record) throw new UnauthorizedError('not_authenticated');
  const user = db.get('users', record.userId);
  const member = db.get('members', record.userId);
  if (!user || !member || (user.status !== 'active' && user.status !== 'pending')) {
    throw new UnauthorizedError('session_expired');
  }
  if (member.memberType !== 'parent') throw new ForbiddenError('permission_denied');
  return member;
}

function assertMayVerify(subject: Subject): void {
  if (!can(subject, 'account.verify'))
    throw new ForbiddenError('permission_denied', 'account.verify');
}

function assertBothChapters(
  subject: Subject,
  child: MemberRecord,
  parent: MemberRecord | undefined,
): void {
  if (!canVerifyAccount(subject, child) || (parent && !canVerifyAccount(subject, parent))) {
    throw new ForbiddenError('permission_denied', 'account.verify');
  }
}

export function createMockMinorRepository(): MinorRepository {
  return {
    list: () =>
      mockCall((): MinorReviewItem[] => {
        const subject = requireSubject();
        assertMayVerify(subject);
        return db
          .list('signupRequests')
          .map((request) => ({ request, member: db.get('members', request.userId) }))
          .filter(
            (row): row is { request: SignupRequest; member: MemberRecord } =>
              !!row.member &&
              row.member.memberType !== 'parent' &&
              isPendingMinorRequest(row.request, row.member) &&
              db.get('users', row.request.userId)?.status === 'pending' &&
              canVerifyAccount(subject, row.member),
          )
          .sort((a, b) => a.request.submittedAt.localeCompare(b.request.submittedAt))
          .map(({ member, request }) => reviewItemOf(member, request));
      }),

    decide: (input) =>
      mockCall((): MinorReviewItem => {
        const subject = requireSubject();
        assertMayVerify(subject);
        const data = validateInput(minorDecisionSchema, input);
        const { member: child, request } = pendingChild(subject, data.childId);
        const parent = parentOfChild(child.userId);
        const item = reviewItemOf(child, request);

        if (data.decision === 'reject') {
          assertBothChapters(subject, child, parent);
          db.transaction(() => {
            eraseSignup(child.userId);
            // The parent account goes too when it waits for nobody else.
            if (parent && db.get('users', parent.userId)?.status === 'pending') {
              const others = parent.linkedMemberIds.filter(
                (id) => id !== child.userId && db.get('users', id)?.status === 'pending',
              );
              if (others.length === 0) eraseSignup(parent.userId);
            }
            appendAudit(subject, {
              action: 'minor.review_rejected',
              entityType: 'member',
              entityId: child.userId,
              chapterId: child.chapterId,
              summary: auditText('Rejected a minor and parent', 'Отхвърлен непълнолетен и родител'),
              metadata: { decision: 'reject' },
            });
          });
          return { ...item, status: 'rejected' };
        }

        // Approve: a parent account that is pending or active, and for an under-14 the parent's consent.
        if (!parent) throw new ConflictError('peopleDb.errors.parentMissing');
        assertBothChapters(subject, child, parent);
        const parentStatus = db.get('users', parent.userId)?.status;
        if (parentStatus !== 'pending' && parentStatus !== 'active') {
          throw new ConflictError('peopleDb.errors.parentMissing');
        }
        if (needsParentConsent(child.private.birthDate, clock.now()) && item.status !== 'ready') {
          throw new ConflictError('peopleDb.errors.parentConsentMissing');
        }
        db.transaction(() => {
          activateAccount({
            member: child,
            claimedDemId: request.claimedDemId,
            childDemId: null,
            approver: subject,
            approverId: subject.userId,
            via: 'verification',
          });
          if (parentStatus === 'pending') {
            const stored = db.require('members', parent.userId, 'member');
            activateAccount({
              member: stored,
              claimedDemId: null,
              childDemId: null,
              childUserId: child.userId,
              approver: subject,
              approverId: subject.userId,
              via: 'verification',
            });
          } else {
            db.update('members', parent.userId, (m) => ({
              ...m,
              linkedMemberIds: [...new Set([...m.linkedMemberIds, child.userId])],
            }));
          }
          appendAudit(subject, {
            action: 'minor.review_approved',
            entityType: 'member',
            entityId: child.userId,
            chapterId: child.chapterId,
            summary: auditText('Approved a minor and parent', 'Одобрен непълнолетен и родител'),
            metadata: { decision: 'approve' },
          });
        });
        return { ...item, status: 'approved' };
      }),

    linkParent: (parentId, childId) =>
      mockCall((): void => {
        const subject = requireSubject();
        assertMayVerify(subject);
        const parent = db.get('members', parentId);
        if (!parent || parent.memberType !== 'parent') throw new NotFoundError('member', parentId);
        const { member: child } = pendingChild(subject, childId);
        assertBothChapters(subject, child, parent);
        const status = db.get('users', parentId)?.status;
        if (status !== 'pending' && status !== 'active')
          throw new NotFoundError('member', parentId);
        // The link is the administrator's trust step: a pending parent is trusted for this child from here on
        // (`parentOfChild` reads `linkedMemberIds`; SQL: an open `parent_child_links` row, source 'admin').
        db.transaction(() => {
          db.update('members', parentId, (m) => ({
            ...m,
            linkedMemberIds: [...new Set([...m.linkedMemberIds, childId])],
          }));
          appendAudit(subject, {
            action: 'parent.linked',
            entityType: 'member',
            entityId: childId,
            chapterId: child.chapterId,
            summary: auditText('Linked a parent', 'Свързан родител'),
            metadata: { count: 1 },
          });
        });
      }),

    giveParentConsent: (childId) =>
      mockCall((): void => {
        const parent = parentActor();
        const child = db.get('members', childId);
        const linked = parentOfChild(childId);
        if (!child || linked?.userId !== parent.userId) throw new NotFoundError('member', childId);
        if (!needsParentConsent(child.private.birthDate, clock.now())) {
          throw new ConflictError('peopleDb.errors.childGivesOwnConsent');
        }
        if (child.private.consents.some((c) => !!c.givenByUserId)) return;
        const now = clock.nowIso();
        const batchId = createId('cb');
        const current = currentConsentVersions();
        const consents: ConsentRecord[] = CONSENT_KINDS.map((kind) => ({
          kind,
          version: current[kind] ?? '',
          acceptedAt: now,
          batchId,
          givenByUserId: parent.userId,
        }));
        db.transaction(() => {
          db.update('members', childId, (m) => ({
            ...m,
            private: { ...m.private, consents },
          }));
          appendAudit(null, {
            action: 'parent.consent_given',
            actorId: parent.userId,
            scope: 'self',
            entityType: 'member',
            entityId: childId,
            chapterId: child.chapterId,
            summary: auditText('Gave consent for a child', 'Дадено съгласие за дете'),
            metadata: { count: consents.length },
          });
        });
      }),
  };
}
