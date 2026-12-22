import { canInvite, canInviteAnywhere, invitationIsPreApproved } from '@/auth/policy';
import { invitationSchema } from '@/auth/schemas';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/data/errors';
import type { InvitationRepository } from '@/data/repositories';
import { appendAudit, db, mockCall, requireSubject } from '@/data/store';
import {
  INVITATION_TTL_DAYS,
  type ID,
  type Invitation,
  type InvitationPreview,
  type InvitationView,
  type LocalizedText,
  type Subject,
} from '@/domain';
import { effectiveMemberType, needsParentConsent, presumedMinor } from '@/domain/rules/people';
import { clock } from '@/lib/clock';
import { createId } from '@/lib/ids';
import { paths } from '@/lib/routes';

import { byNewest, displayNameOf, msg, personRef, validateInput } from '../helpers';
import { invitationStatus, liveInvitation, newLinkToken } from '../services/invitations';

/**
 * Invitations — emulated FastAPI endpoints. Roster managers and account approvers invite people to
 * the chapters in their scope. The link is returned for on-screen sharing instead of being
 * emailed. An invitation from someone who may approve accounts is "pre-approved": accepting it
 * opens the account without the verification queue (see the signup repository).
 */

const sameText = (value: string): LocalizedText => ({ en: value, bg: value });

/**
 * The staff view. `token` and `link` exist only in the result of `create` and `resend` (the
 * database keeps a hash, never the token; row S4), never in the list.
 */
function toView(invitation: Invitation, withLink = false): InvitationView {
  const { token, ...rest } = invitation;
  return {
    ...rest,
    status: invitationStatus(invitation),
    inviter: personRef(invitation.invitedBy),
    chapterName: db.get('chapters', invitation.chapterId)?.name ?? null,
    ...(withLink ? { token, link: paths.invite(token) } : {}),
  };
}

function assertMayInviteAnywhere(subject: Subject): void {
  if (!canInviteAnywhere(subject)) {
    throw new ForbiddenError('permission_denied', 'member.access.manage');
  }
}

function emailHasAccount(email: string): boolean {
  return (
    db.count('credentials', (c) => c.username.toLowerCase() === email) > 0 ||
    db.count('members', (m) => m.private.email.toLowerCase() === email) > 0
  );
}

export function createMockInvitationRepository(): InvitationRepository {
  return {
    list: () =>
      mockCall((): InvitationView[] => {
        const subject = requireSubject();
        assertMayInviteAnywhere(subject);
        return (
          db
            // Claim links (waves) and parent invitations belong to the people screens, not this list.
            .find(
              'invitations',
              (i) => (i.kind ?? 'staff') === 'staff' && canInvite(subject, i.chapterId),
            )
            .sort(byNewest((i) => i.createdAt))
            .map((i) => toView(i))
        );
      }),

    create: (input) =>
      mockCall((): InvitationView => {
        const subject = requireSubject();
        assertMayInviteAnywhere(subject);
        const data = validateInput(invitationSchema, input);
        const chapter = db.get('chapters', data.chapterId);
        if (!chapter || chapter.status !== 'active') {
          throw new ValidationError({ chapterId: 'messages.validation.unknownChapter' });
        }
        if (!canInvite(subject, data.chapterId)) {
          throw new ForbiddenError('permission_denied', 'member.access.manage');
        }
        if (emailHasAccount(data.email))
          throw new ConflictError('invitations.errors.alreadyMember');
        if (
          db.count('invitations', (i) => i.email === data.email && !!liveInvitation(i.token)) > 0
        ) {
          throw new ConflictError('invitations.errors.alreadyInvited');
        }

        const now = clock.now();
        const invitation: Invitation = {
          id: createId('inv'),
          token: newLinkToken(),
          kind: 'staff',
          personId: null,
          childUserId: null,
          email: data.email,
          firstName: data.firstName,
          lastName: data.lastName,
          memberType: data.memberType,
          chapterId: data.chapterId,
          demId: data.memberType === 'parent' ? null : data.demId,
          childDemId: data.memberType === 'parent' ? data.childDemId : null,
          invitedBy: subject.userId,
          preApproved:
            invitationIsPreApproved(subject, data.chapterId) &&
            (data.memberType === 'parent' ? !!data.childDemId : !!data.demId),
          createdAt: now.toISOString(),
          expiresAt: new Date(now.getTime() + INVITATION_TTL_DAYS * 86_400_000).toISOString(),
          status: 'pending',
          acceptedAt: null,
          acceptedUserId: null,
          revokedAt: null,
        };
        db.transaction(() => {
          db.upsert('invitations', invitation);
          appendAudit(subject, {
            action: 'invitation.created',
            entityType: 'invitation',
            entityId: invitation.id,
            chapterId: invitation.chapterId,
            summary: msg('messages.audit.invitationCreated', {
              name: sameText(`${invitation.firstName} ${invitation.lastName}`),
              chapter: chapter.name,
            }),
            metadata: { memberType: invitation.memberType, preApproved: invitation.preApproved },
          });
        });
        return toView(invitation, true);
      }),

    revoke: (invitationId: ID) =>
      mockCall((): InvitationView => {
        const subject = requireSubject();
        const invitation = db.get('invitations', invitationId);
        if (!invitation || !canInvite(subject, invitation.chapterId)) {
          throw new NotFoundError('invitation', invitationId);
        }
        if (invitationStatus(invitation) !== 'pending') {
          throw new ConflictError('invitations.errors.notPending');
        }
        const revoked: Invitation = {
          ...invitation,
          status: 'revoked',
          revokedAt: clock.nowIso(),
        };
        db.transaction(() => {
          db.upsert('invitations', revoked);
          appendAudit(subject, {
            action: 'invitation.revoked',
            entityType: 'invitation',
            entityId: invitation.id,
            chapterId: invitation.chapterId,
            summary: msg('messages.audit.invitationRevoked', {
              name: sameText(`${invitation.firstName} ${invitation.lastName}`),
            }),
          });
        });
        return toView(revoked);
      }),

    resend: (invitationId: ID) =>
      mockCall((): InvitationView => {
        const subject = requireSubject();
        const invitation = db.get('invitations', invitationId);
        if (!invitation || !canInvite(subject, invitation.chapterId)) {
          throw new NotFoundError('invitation', invitationId);
        }
        if (invitation.status !== 'pending') {
          throw new ConflictError('invitations.errors.notPending');
        }
        // A new link replaces the old one, and the invitation is valid for another 14 days.
        const renewed: Invitation = {
          ...invitation,
          token: newLinkToken(),
          expiresAt: new Date(
            clock.now().getTime() + INVITATION_TTL_DAYS * 86_400_000,
          ).toISOString(),
        };
        db.transaction(() => {
          db.upsert('invitations', renewed);
          appendAudit(subject, {
            action: 'invitation.resent',
            entityType: 'invitation',
            entityId: invitation.id,
            chapterId: invitation.chapterId,
            summary: msg('accounts.audit.invitationResent'),
            metadata: { memberType: invitation.memberType },
          });
        });
        return toView(renewed, true);
      }),

    preview: (token) =>
      mockCall((): InvitationPreview => {
        const invitation = liveInvitation(token);
        const chapter = invitation ? db.get('chapters', invitation.chapterId) : undefined;
        if (!invitation || !chapter) throw new NotFoundError('invitation', token);
        const kind = invitation.kind ?? 'staff';
        const person =
          kind === 'claim' && invitation.personId
            ? db.get('personRecords', invitation.personId)
            : undefined;
        if (kind === 'claim' && !person) throw new NotFoundError('invitation', token);
        const now = clock.now();
        const birthDate = person?.birthDate ?? null;
        const needsBirthDate = !!person && birthDate === null;
        const memberType = person
          ? effectiveMemberType(person.memberType, birthDate, now, person.majorityOn)
          : invitation.memberType;
        // Never a birth date, address, phone or restricted field: the answers below are yes or no.
        const isMinorNow = person ? presumedMinor(person.memberType, birthDate, now) : false;
        // Six fields and nothing about the invitee but a masked email address (logic bug 8, row S2).
        const [local = '', domain = ''] = invitation.email.split('@');
        return {
          valid: true,
          chapterName: chapter.name,
          memberType,
          inviterName: displayNameOf(invitation.invitedBy),
          expiresAt: invitation.expiresAt,
          emailHint: `${local.slice(0, 1)}***@${domain}`,
          kind,
          needsBirthDate,
          isMinor: isMinorNow,
          underParentConsentAge:
            !!person && birthDate !== null && needsParentConsent(birthDate, now),
          requiresParentEmail: !!person && isMinorNow,
          firstName: person ? person.firstNameEn : null,
        };
      }),
  };
}
