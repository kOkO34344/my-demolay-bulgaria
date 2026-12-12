import {
  can,
  canChangeMemberStatus,
  canEditMemberProfile,
  canManageMember,
  canVerifyAccount,
  canViewDirectory,
} from '@/auth/policy';
import { maxRoleRank } from '@/auth/roles';
import { ForbiddenError, NotFoundError, ValidationError } from '@/data/errors';
import type { MemberRepository } from '@/data/repositories';
import {
  appendAudit,
  assignmentsFor,
  db,
  mockCall,
  requireSubject,
  type MemberRecord,
} from '@/data/store';
import { compareDirectoryEntries } from '@/domain/rules/directory';
import { isKnownTransition } from '@/domain/rules/memberStatus';
import {
  memberStatusChangeSchema,
  ownProfileUpdateSchema,
  phoneChangeConfirmSchema,
  phoneChangeRequestSchema,
} from '@/domain/schemas';
import type {
  AccountStatus,
  CurrentMember,
  DirectoryEntry,
  ID,
  MemberDetail,
  MemberSummary,
  Paginated,
  PhoneChangeTicket,
  Subject,
} from '@/domain';
import { clock } from '@/lib/clock';
import { paths } from '@/lib/routes';

import { matchesSearch, msg, oneTimeCode, paginate, validateInput } from '../helpers';
import { accountStatusLabel } from '../services/labels';
import { notifyUsers } from '../services/notify';
import {
  directoryEntryFor,
  listedCandidates,
  toCurrentMember,
  toMemberDetail,
  toMemberSummary,
} from '../services/views';

/**
 * Members, privacy-first directory and in-app messaging — emulated FastAPI endpoints.
 * Ordinary members only ever receive DirectoryEntry projections (no contact data). Staff rosters
 * (MemberSummary) carry no contact data either; restricted fields appear only in MemberDetail
 * when the policy allows (`canViewMemberPrivateFields`).
 */

/**
 * Staff reads (decision 10): `member.access.manage` in the row's chapter scope, or the member's own
 * record. `chapter.directory.read` and `role.read` do not open the roster; the directory is
 * separate (`directory()`), and the M3 RLS on members must mirror this rule.
 */
function canSeeMember(subject: Subject, record: MemberRecord): boolean {
  return (
    record.userId === subject.userId ||
    can(subject, 'member.access.manage', { chapterId: record.chapterId })
  );
}

function visibleMember(subject: Subject, userId: ID): MemberRecord {
  const record = db.get('members', userId);
  if (!record || !canSeeMember(subject, record)) throw new NotFoundError('member', userId);
  return record;
}

/** A phone-change code is valid for 30 minutes and may be tried 5 times (as the signup codes). */
export const PHONE_CODE_TTL_MINUTES = 30;
export const PHONE_CODE_ATTEMPTS = 5;

const STATUS_NOTIFICATION: Record<AccountStatus, string> = {
  active: 'accountActivated',
  suspended: 'accountSuspended',
  pending: 'accountPending',
  expelled: 'accountExpelled',
};

/** Suspension and expulsion revoke every role immediately (docs/ROLES-AND-PERMISSIONS.md §5). */
const REVOKING_STATUSES: readonly AccountStatus[] = ['suspended', 'expelled'];

export function createMockMemberRepository(): MemberRepository {
  return {
    getMe: () =>
      mockCall((): CurrentMember => {
        const subject = requireSubject();
        return toCurrentMember(db.require('members', subject.userId, 'member'));
      }),

    updateOwnProfile: (input) =>
      mockCall((): CurrentMember => {
        const subject = requireSubject();
        const record = db.require('members', subject.userId, 'member');
        if (!canEditMemberProfile(subject, record)) {
          throw new ForbiddenError('permission_denied', 'member.profile.update');
        }
        // The schema only knows bio, avatar and privacy (the phone has its own verified flow): chapter, imported position,
        // role and scope can never be changed here, whatever the client sends.
        const data = validateInput(ownProfileUpdateSchema, input);
        const changed: string[] = [];
        const updated = db.update(
          'members',
          subject.userId,
          (current) => {
            const next = {
              ...current,
              private: { ...current.private },
              privacy: { ...current.privacy },
            };
            if (data.bio !== undefined) {
              next.bio = data.bio === null || data.bio === '' ? null : data.bio;
              changed.push('bio');
            }
            if (data.avatarUrl !== undefined) {
              next.avatarUrl = data.avatarUrl;
              changed.push('avatar');
            }
            if (data.privacy) {
              if (data.privacy.showInDirectory !== undefined) {
                if (data.privacy.showInDirectory && current.memberType === 'parent') {
                  throw new ForbiddenError('permission_denied', 'member.profile.update');
                }
                next.privacy.showInDirectory = data.privacy.showInDirectory;
              }
              if (data.privacy.allowMessages !== undefined) {
                next.privacy.allowMessages = data.privacy.allowMessages;
              }
              changed.push('privacy');
            }
            return next;
          },
          'member',
        );
        appendAudit(subject, {
          action: 'member.profile_updated',
          entityType: 'member',
          entityId: subject.userId,
          chapterId: updated.chapterId,
          summary: msg('messages.audit.profileUpdated'),
          metadata: { fields: changed.join(',') },
        });
        return toCurrentMember(updated);
      }),

    requestPhoneChange: (input) =>
      mockCall((): PhoneChangeTicket => {
        const subject = requireSubject();
        const record = db.require('members', subject.userId, 'member');
        if (!canEditMemberProfile(subject, record)) {
          throw new ForbiddenError('permission_denied', 'member.profile.update');
        }
        const data = validateInput(phoneChangeRequestSchema, input);
        const code = oneTimeCode();
        const expiresAt = new Date(
          clock.now().getTime() + PHONE_CODE_TTL_MINUTES * 60_000,
        ).toISOString();
        // The stored number stays as it is until the code is confirmed (bug 6).
        db.update(
          'members',
          subject.userId,
          {
            pendingPhone: { phone: data.phone, code, expiresAt, attemptsLeft: PHONE_CODE_ATTEMPTS },
          },
          'member',
        );
        appendAudit(subject, {
          action: 'member.profile_updated',
          entityType: 'member',
          entityId: subject.userId,
          chapterId: record.chapterId,
          summary: msg('messages.audit.profileUpdated'),
          // Field names only, never the number.
          metadata: { fields: 'phone_change_requested' },
        });
        return {
          phone: data.phone,
          expiresAt,
          attemptsLeft: PHONE_CODE_ATTEMPTS,
          simulatedCode: code,
        };
      }),

    confirmPhoneChange: (input) =>
      mockCall((): CurrentMember => {
        const subject = requireSubject();
        const record = db.require('members', subject.userId, 'member');
        if (!canEditMemberProfile(subject, record)) {
          throw new ForbiddenError('permission_denied', 'member.profile.update');
        }
        const data = validateInput(phoneChangeConfirmSchema, input);
        const pending = record.pendingPhone;
        if (!pending) throw new ValidationError({ code: 'profile.phone.errors.nothingPending' });
        if (pending.expiresAt <= clock.nowIso()) {
          db.update('members', subject.userId, { pendingPhone: undefined }, 'member');
          throw new ValidationError({ code: 'profile.phone.errors.expired' });
        }
        if (pending.code !== data.code) {
          const attemptsLeft = pending.attemptsLeft - 1;
          // The last wrong attempt discards the request: a new code has to be requested.
          db.update(
            'members',
            subject.userId,
            { pendingPhone: attemptsLeft > 0 ? { ...pending, attemptsLeft } : undefined },
            'member',
          );
          throw new ValidationError({
            code:
              attemptsLeft > 0
                ? 'profile.phone.errors.wrongCode'
                : 'profile.phone.errors.tooManyAttempts',
          });
        }
        const updated = db.update(
          'members',
          subject.userId,
          (current) => ({
            ...current,
            private: { ...current.private, phone: pending.phone },
            phoneVerifiedAt: clock.nowIso(),
            pendingPhone: undefined,
          }),
          'member',
        );
        appendAudit(subject, {
          action: 'member.profile_updated',
          entityType: 'member',
          entityId: subject.userId,
          chapterId: updated.chapterId,
          summary: msg('messages.audit.profileUpdated'),
          metadata: { fields: 'phone_verified' },
        });
        return toCurrentMember(updated);
      }),

    list: (query) =>
      mockCall((): Paginated<MemberSummary> => {
        const subject = requireSubject();
        if (!can(subject, 'member.access.manage')) {
          throw new ForbiddenError('permission_denied', 'member.access.manage');
        }
        const items = db
          .list('members')
          .filter((m) => can(subject, 'member.access.manage', { chapterId: m.chapterId }))
          .filter((m) => !query.chapterId || m.chapterId === query.chapterId)
          .map(toMemberSummary)
          // Name and imported position only: never username or email.
          .filter((s) => matchesSearch(query.search, s.displayName, s.importedPosition?.title))
          .filter(
            (s) =>
              !query.role || query.role === 'all' || s.roles.some((r) => r.role === query.role),
          )
          .filter(
            (s) =>
              !query.memberType || query.memberType === 'all' || s.memberType === query.memberType,
          )
          .filter((s) => !query.status || query.status === 'all' || s.status === query.status)
          .sort(
            (a, b) =>
              a.chapterId.localeCompare(b.chapterId) ||
              a.displayName.en.localeCompare(b.displayName.en),
          );
        return paginate(items, query.page, query.pageSize);
      }),

    get: (userId) =>
      mockCall((): MemberDetail => {
        const subject = requireSubject();
        return toMemberDetail(visibleMember(subject, userId), subject);
      }),

    directory: (chapterId) =>
      mockCall((): DirectoryEntry[] => {
        const subject = requireSubject();
        if (!db.get('chapters', chapterId)) throw new NotFoundError('chapter', chapterId);
        if (!canViewDirectory(subject, chapterId)) {
          throw new ForbiddenError('permission_denied', 'chapter.read');
        }
        const now = clock.now();
        return listedCandidates(chapterId)
          .map((m) => directoryEntryFor(m, subject.userId, chapterId, now))
          .sort(compareDirectoryEntries);
      }),

    setStatus: (input) =>
      mockCall((): MemberDetail => {
        const subject = requireSubject();
        const data = validateInput(memberStatusChangeSchema, input);
        const record = visibleMember(subject, data.userId);
        if (record.userId === subject.userId) throw new ForbiddenError('self_action');
        const user = db.require('users', record.userId, 'user');
        if (!isKnownTransition(user.status, data.status)) {
          throw new ForbiddenError('invalid_transition');
        }
        // Activating a pending account is the administrator verification step.
        if (user.status === 'pending') {
          if (!canVerifyAccount(subject, record)) {
            throw new ForbiddenError('permission_denied', 'account.verify');
          }
        } else if (!canManageMember(subject, record)) {
          throw new ForbiddenError('permission_denied', 'member.access.manage');
        }
        const targetAssignments = assignmentsFor(record.userId);
        const systemManager = can(subject, 'member.access.manage', { level: 'national' });
        if (
          user.status !== 'pending' &&
          !systemManager &&
          maxRoleRank(targetAssignments) >= maxRoleRank(subject.roles)
        ) {
          throw new ForbiddenError('role_escalation');
        }
        // The shared predicate has the last word (for example expelled -> active is national only).
        if (
          !canChangeMemberStatus(
            subject,
            { userId: record.userId, chapterId: record.chapterId, status: user.status },
            targetAssignments,
            data.status,
          )
        ) {
          throw new ForbiddenError('permission_denied', 'member.access.manage');
        }
        const at = clock.nowIso();
        const revokes = REVOKING_STATUSES.includes(data.status);
        const specialToEnd = revokes
          ? db.find('specialAssignments', (sa) => sa.userId === record.userId && !sa.revokedAt)
          : [];
        db.transaction(() => {
          db.update('users', record.userId, { status: data.status }, 'user');
          // Leaving "pending" settles any open signup request (verification queue).
          if (user.status === 'pending') db.remove('signupRequests', record.userId);
          if (revokes) {
            for (const assignment of targetAssignments) {
              db.upsert('roleAssignments', { ...assignment, endedAt: at });
            }
            for (const special of specialToEnd) {
              db.upsert('specialAssignments', {
                ...special,
                revokedAt: at,
                revokedBy: subject.userId,
                revokeReason: null,
              });
            }
          }
          // The reason lives in the audit summary only; the member's notification is generic.
          appendAudit(subject, {
            action: 'member.status_changed',
            entityType: 'member',
            entityId: record.userId,
            chapterId: record.chapterId,
            summary: msg('messages.audit.memberStatusChanged', {
              name: record.displayName,
              status: accountStatusLabel(data.status),
              reason: data.reason,
            }),
            metadata: {
              from: user.status,
              to: data.status,
              rolesEnded: revokes ? targetAssignments.map((a) => a.role).join(',') : '',
              specialAssignmentsEnded: revokes ? specialToEnd.length : 0,
            },
          });
          notifyUsers([record.userId], {
            category: 'account',
            title: msg(`messages.notifications.${STATUS_NOTIFICATION[data.status]}.title`),
            body: msg(`messages.notifications.${STATUS_NOTIFICATION[data.status]}.body`),
            link: { to: paths.profile(), entityType: 'member', entityId: record.userId },
            actorId: subject.userId,
          });
        });
        return toMemberDetail(db.require('members', record.userId, 'member'), subject);
      }),

    // In-app messaging is disabled (bug 9): no message may be created or read through the contract
    // until Phase 3 brings audit and adult-minor rules. Stored seed messages are never exposed.
    sendMessage: () =>
      mockCall((): never => {
        requireSubject();
        throw new ForbiddenError('messaging_disabled');
      }),

    listMyMessages: () =>
      mockCall(() => {
        requireSubject();
        return [];
      }),

    markMessageRead: (messageId) =>
      mockCall(() => {
        const subject = requireSubject();
        const message = db.get('messages', messageId);
        if (!message || message.toUserId !== subject.userId) {
          throw new NotFoundError('message', messageId);
        }
        if (!message.readAt) db.update('messages', messageId, { readAt: clock.nowIso() });
      }),
  };
}
