import {
  announcementTarget,
  can,
  canApprovePublicMirror,
  canEditAnnouncement,
  canViewEventNotes,
  canViewMemberPrivateFields,
  eventTarget,
} from '@/auth/policy';
import { assignmentsFor, db, type MemberRecord } from '@/data/store';
import { hasPhotoConsent } from '@/domain/rules/consents';
import { needsParentConsent } from '@/domain/rules/people';
import { isOnPublicSite, publicMirrorState } from '@/domain/rules/announcements';
import { computeParticipantTotals } from '@/domain/rules/events';
import { isListedInDirectory, toDirectoryEntry } from '@/domain/rules/directory';
import type {
  Announcement,
  AnnouncementView,
  CurrentMember,
  DirectoryEntry,
  Event,
  EventView,
  ID,
  MemberDetail,
  MemberPrivateFields,
  MemberProfile,
  MemberSummary,
  ParticipantTotals,
  Resource,
  ResourceView,
  Subject,
} from '@/domain';
import { clock } from '@/lib/clock';

import { chapterName, personRef } from '../helpers';

import { isAdultUser } from './ages';
import { consentStatusFor } from './consents';
import { isLeaderFor } from './subjects';

/** DTO projections shared by the mock repositories (the "response models" of the API). */

/** The author, an editor of the post, or an approver for its audience. */
function managesAnnouncement(subject: Subject, post: Announcement, now: Date): boolean {
  return (
    post.authorId === subject.userId ||
    canEditAnnouncement(subject, post, now) ||
    can(subject, 'post.approve', announcementTarget(post), now)
  );
}

/**
 * The public-site state as this viewer may see it. A published post only waits for an adult when
 * its author is under 18, so readers who do not manage the post just learn whether it is on the
 * public site: the sign-off and its approver would tell them the author's age.
 */
function publicMirrorFor(
  post: Announcement,
  subject: Subject,
  now: Date,
): Pick<AnnouncementView, 'publicMirror' | 'publicState' | 'publicApprover'> {
  if (managesAnnouncement(subject, post, now)) {
    return {
      publicMirror: post.publicMirror,
      publicState: publicMirrorState(post),
      publicApprover: post.publicMirror.approvedBy ? personRef(post.publicMirror.approvedBy) : null,
    };
  }
  const onPublicSite = isOnPublicSite(post);
  return {
    publicMirror: { requested: onPublicSite, approvedBy: null, approvedAt: null },
    publicState: onPublicSite ? 'approved' : 'off',
    publicApprover: null,
  };
}

export function toAnnouncementView(
  post: Announcement,
  subject: Subject,
  now: Date = clock.now(),
): AnnouncementView {
  return {
    ...post,
    author: personRef(post.authorId),
    reviewer: post.reviewerId ? personRef(post.reviewerId) : null,
    chapterName: chapterName(post.chapterId),
    isRead: !!db.get('announcementReads', `${post.id}:${subject.userId}`),
    ...publicMirrorFor(post, subject, now),
    canApprovePublic: canApprovePublicMirror(subject, post, isAdultUser(subject.userId, now), now),
  };
}

export function totalsForEvent(event: Pick<Event, 'id' | 'capacity'>): ParticipantTotals {
  return computeParticipantTotals(
    event.capacity,
    db.find('rsvps', (r) => r.eventId === event.id),
  );
}

/** The meeting link of an online event reaches organizers and people who replied going or maybe. */
function mayReadEventUrl(event: Event, subject: Subject, myRsvp: EventView['myRsvp']): boolean {
  return (
    myRsvp === 'going' || myRsvp === 'maybe' || can(subject, 'event.update', eventTarget(event))
  );
}

export function toEventView(event: Event, subject: Subject, now: Date = clock.now()): EventView {
  const myRsvp = db.get('rsvps', `${event.id}:${subject.userId}`)?.status ?? null;
  // A member-added event shows its creator (the organizer) only to that creator and to the managers (M2i).
  const hidden =
    event.addedByMember &&
    event.createdBy !== subject.userId &&
    !can(subject, 'event.update', eventTarget(event), now);
  return {
    ...event,
    organizerId: hidden ? null : event.organizerId,
    createdBy: hidden ? null : event.createdBy,
    location: mayReadEventUrl(event, subject, myRsvp)
      ? event.location
      : { ...event.location, url: null },
    notes: canViewEventNotes(subject, event, now) ? event.notes : [],
    organizer: hidden ? null : personRef(event.organizerId),
    chapterName: chapterName(event.chapterId),
    myRsvp,
    totals: totalsForEvent(event),
  };
}

export function toResourceView(resource: Resource): ResourceView {
  return {
    ...resource,
    uploader: personRef(resource.uploadedBy),
    chapterName: chapterName(resource.chapterId),
  };
}

/** Public profile (restricted fields removed). */
export function toMemberProfile(record: MemberRecord): MemberProfile {
  return {
    userId: record.userId,
    firstName: record.firstName,
    lastName: record.lastName,
    displayName: record.displayName,
    avatarUrl: record.avatarUrl,
    memberType: record.memberType,
    demId: record.demId,
    linkedMemberIds: [...record.linkedMemberIds],
    chapterId: record.chapterId,
    importedPosition: record.importedPosition,
    joinedAt: record.joinedAt,
    bio: record.bio,
    notificationPreferences: record.notificationPreferences,
    privacy: record.privacy,
  };
}

export function toCurrentMember(record: MemberRecord): CurrentMember {
  return {
    ...toMemberProfile(record),
    language: record.language ?? 'bg',
    account: db.require('users', record.userId, 'user'),
    private: privateFieldsOf(record),
    pendingPhone: pendingPhoneView(record),
    linkedMembers: linkedChildIds(record).map((id) => {
      const { displayName } = personRef(id);
      const child = db.get('members', id);
      const parentConsent: 'needed' | 'given' | 'not_needed' =
        !child || !needsParentConsent(child.private.birthDate, clock.now())
          ? 'not_needed'
          : child.private.consents.some((c) => !!c.givenByUserId)
            ? 'given'
            : 'needed';
      const consentStale =
        child && parentConsent === 'given' ? consentStatusFor(child).stale.length > 0 : undefined;
      return {
        id,
        displayName,
        parentConsent,
        ...(consentStale === undefined ? {} : { consentStale }),
      };
    }),
  };
}

/**
 * The children a parent is linked to. A parent whose account still waits for approval has no
 * `linkedMemberIds` yet: the child whose parent link they accepted counts, so they can give an
 * under-14's consent before the review (M2d.8).
 */
function linkedChildIds(record: MemberRecord): string[] {
  if (record.memberType !== 'parent') return record.linkedMemberIds;
  const accepted = db
    .find(
      'invitations',
      (i) =>
        i.kind === 'minor_claim' && i.status === 'accepted' && i.acceptedUserId === record.userId,
    )
    .map((i) => i.childUserId)
    .filter((id): id is string => !!id && !!db.get('members', id));
  return [...new Set([...record.linkedMemberIds, ...accepted])];
}

/** Restricted fields as the contract returns them (a record without a change counts as verified). */
function privateFieldsOf(record: MemberRecord): MemberPrivateFields {
  return {
    ...record.private,
    phoneVerifiedAt:
      record.phoneVerifiedAt === undefined
        ? `${record.joinedAt}T00:00:00.000Z`
        : record.phoneVerifiedAt,
  };
}

/** The open phone change without its code; an expired request is not shown. */
function pendingPhoneView(record: MemberRecord): CurrentMember['pendingPhone'] {
  const pending = record.pendingPhone;
  if (!pending || pending.expiresAt <= clock.nowIso()) return null;
  return { phone: pending.phone, expiresAt: pending.expiresAt, attemptsLeft: pending.attemptsLeft };
}

/** A photo is shown to others only when the member gave photo consent (decision 12). */
export function sharedAvatarUrl(record: MemberRecord): string | null {
  return hasPhotoConsent(record.private.consents) ? record.avatarUrl : null;
}

/** Staff roster row: no contact data and no username (the login name is an email address). */
export function toMemberSummary(record: MemberRecord): MemberSummary {
  const user = db.require('users', record.userId, 'user');
  return {
    userId: record.userId,
    displayName: record.displayName,
    avatarUrl: sharedAvatarUrl(record),
    chapterId: record.chapterId,
    status: user.status,
    memberType: record.memberType,
    roles: assignmentsFor(record.userId).map((a) => ({ role: a.role, scope: a.scope })),
    importedPosition: record.importedPosition,
    joinedAt: record.joinedAt,
    lastLoginAt: user.lastLoginAt,
  };
}

/** Staff detail; `private` only when the viewer may see restricted fields. */
export function toMemberDetail(
  record: MemberRecord,
  subject: Subject,
  now: Date = clock.now(),
): MemberDetail {
  const privateFields = canViewMemberPrivateFields(subject, record, now)
    ? privateFieldsOf(record)
    : null;
  const { username, ...account } = db.require('users', record.userId, 'user');
  return {
    ...toMemberProfile(record),
    avatarUrl: record.userId === subject.userId ? record.avatarUrl : sharedAvatarUrl(record),
    account: { ...account, username: privateFields ? username : null },
    roleAssignments: assignmentsFor(record.userId),
    specialAssignments: db
      .find('specialAssignments', (sa) => sa.userId === record.userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    linkedMembers: record.linkedMemberIds.map((id) => ({ ...personRef(id), avatarUrl: null })),
    private: privateFields,
  };
}

/** Privacy-safe directory entry for `viewerId` (leadership computed from permissions). */
export function directoryEntryFor(
  record: MemberRecord,
  viewerId: ID,
  chapterId: ID,
  now: Date = clock.now(),
): DirectoryEntry {
  return toDirectoryEntry(
    { ...record, avatarUrl: sharedAvatarUrl(record) },
    { viewerUserId: viewerId, isLeader: isLeaderFor(record.userId, chapterId, now) },
  );
}

/**
 * Members who may appear in a chapter's directory and leader list: home-chapter members plus
 * members holding a `chapter` or `multi_chapter` assignment for it, each once, opted in and active.
 */
export function listedCandidates(chapterId: ID): MemberRecord[] {
  const seen = new Set<ID>();
  return db.list('members').filter((m) => {
    if (seen.has(m.userId)) return false;
    const status = db.get('users', m.userId)?.status ?? 'pending';
    if (!isListedInDirectory(m, status)) return false;
    const inChapter =
      m.chapterId === chapterId ||
      assignmentsFor(m.userId).some(
        ({ scope }) =>
          (scope.level === 'chapter' || scope.level === 'multi_chapter') &&
          (scope.chapterIds ?? []).includes(chapterId),
      );
    if (inChapter) seen.add(m.userId);
    return inChapter;
  });
}
