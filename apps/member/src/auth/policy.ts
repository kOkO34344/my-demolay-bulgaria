import type {
  AccountStatus,
  Announcement,
  AnnouncementAction,
  AnnouncementStatus,
  Audience,
  AudienceScope,
  EffectiveGrant,
  Event,
  ID,
  Permission,
  PolicyTarget,
  Resource,
  Role,
  Scope,
  SpecialAssignment,
  SpecialAssignmentState,
  Subject,
} from '@/domain';
import { isStatusTransitionAllowed } from '@/domain/rules/memberStatus';
import { clock } from '@/lib/clock';

import { MEMBER_TYPE_GRANTS } from './memberTypes';
import { PERMISSION_CATALOGUE } from './permissions';
import { ROLE_DEFINITIONS, maxRoleRank, roleRank } from './roles';
import { isSpecialAssignable } from './specialAssignments';
import {
  chapterScope,
  normalizeScope,
  resolveGrantScope,
  scopeContains,
  scopeCovers,
} from './scope';

/**
 * Pure authorization policy. Every function takes the acting Subject explicitly so it can be
 * reused by mock repositories (server-side enforcement) and by the UI (visibility of actions).
 * In production the same rules run in FastAPI; the UI checks are for UX only.
 */

// ---------------------------------------------------------------------------------------------
// Special assignments & effective permissions
// ---------------------------------------------------------------------------------------------

export function specialAssignmentState(
  sa: SpecialAssignment,
  now: Date = clock.now(),
): SpecialAssignmentState {
  const t = now.getTime();
  if (sa.revokedAt && Date.parse(sa.revokedAt) <= t) return 'revoked';
  if (t < Date.parse(sa.startsAt)) return 'scheduled';
  if (t >= Date.parse(sa.endsAt)) return 'expired';
  return 'active';
}

export function activeSpecialAssignments(
  subject: Subject,
  now: Date = clock.now(),
): SpecialAssignment[] {
  return subject.specialAssignments.filter(
    (sa) => sa.userId === subject.userId && specialAssignmentState(sa, now) === 'active',
  );
}

/** Accounts that hold no permissions at all (suspension and expulsion revoke everything at once). */
export function isAccountLocked(subject: Pick<Subject, 'accountStatus'>): boolean {
  return subject.accountStatus !== 'active';
}

/**
 * A parent whose account still waits for approval signs in to a restricted session (the consent of a
 * child under 14 is theirs to give before the review ends). Only the parent screen opens for it.
 * The server decides who gets such a session; this only names the shape the screens must honour.
 */
export function isRestrictedSession(
  subject: Pick<Subject, 'accountStatus' | 'memberType'> | null | undefined,
): boolean {
  return subject?.accountStatus === 'pending' && subject.memberType === 'parent';
}

/**
 * Member-type grants (at the home chapter) ∪ the grants of every role (each resolved against that
 * role's scope) ∪ active special assignments. Empty for locked accounts.
 */
export function effectivePermissions(subject: Subject, now: Date = clock.now()): EffectiveGrant[] {
  if (isAccountLocked(subject)) return [];
  const home = chapterScope(subject.homeChapterId);
  const fromType: EffectiveGrant[] = MEMBER_TYPE_GRANTS[subject.memberType].map((g) => ({
    permission: g.permission,
    scope: resolveGrantScope(g.scope, home, subject.homeChapterId),
    ...(g.linked ? { linked: true } : {}),
    source: 'member_type',
    sourceId: null,
  }));
  const fromRoles: EffectiveGrant[] = subject.roles.flatMap((held) =>
    ROLE_DEFINITIONS[held.role].grants.map((g) => ({
      permission: g.permission,
      scope: resolveGrantScope(g.scope, held.scope, subject.homeChapterId),
      ...(g.nationalOnly ? { nationalOnly: true } : {}),
      ...(g.linked ? { linked: true } : {}),
      source: 'role' as const,
      sourceId: null,
    })),
  );
  const fromSpecial: EffectiveGrant[] = activeSpecialAssignments(subject, now).map((sa) => ({
    permission: sa.permission,
    scope: normalizeScope(sa.scope),
    source: 'special_assignment',
    sourceId: sa.id,
  }));
  return [...fromType, ...fromRoles, ...fromSpecial];
}

/** Does the target address chapter-level objects (as opposed to national ones)? */
function isChapterTarget(target: PolicyTarget | undefined): boolean {
  if (!target || target.level === 'national') return false;
  return typeof target.chapterId === 'string' || (target.chapterIds?.length ?? 0) > 0;
}

/** Does one effective grant cover the target? Adds the nationalOnly and linked rules to scopeCovers. */
export function grantCovers(
  grant: EffectiveGrant,
  target: PolicyTarget | undefined,
  subject: Pick<Subject, 'userId' | 'linkedMemberIds'>,
): boolean {
  if (grant.nationalOnly && isChapterTarget(target)) return false;
  if (
    grant.linked &&
    grant.scope.level === 'self' &&
    target?.ownerId !== undefined &&
    subject.linkedMemberIds.includes(target.ownerId)
  ) {
    return true;
  }
  return scopeCovers(grant.scope, target, subject.userId);
}

/** Distinct permissions the subject holds at any scope. */
export function permissionSet(subject: Subject, now: Date = clock.now()): Set<Permission> {
  return new Set(effectivePermissions(subject, now).map((g) => g.permission));
}

/**
 * Core check. Without a target: "does the subject hold this permission anywhere?"
 * With a target: does any grant's scope cover the object (see scopeCovers for the rules).
 */
export function can(
  subject: Subject | null | undefined,
  permission: Permission,
  target?: PolicyTarget,
  now: Date = clock.now(),
): boolean {
  if (!subject) return false;
  return effectivePermissions(subject, now).some(
    (g) => g.permission === permission && grantCovers(g, target, subject),
  );
}

export function canAny(
  subject: Subject | null | undefined,
  permissions: readonly Permission[],
  target?: PolicyTarget,
  now: Date = clock.now(),
): boolean {
  return permissions.some((p) => can(subject, p, target, now));
}

export { scopeCovers, scopeContains };

// ---------------------------------------------------------------------------------------------
// Targets
// ---------------------------------------------------------------------------------------------

export function audienceTarget(
  audience: Audience,
  owningChapterId: ID | null = null,
): PolicyTarget {
  switch (audience.scope) {
    case 'national':
    case 'europe':
      return { chapterId: null, level: 'national' };
    case 'chapter':
      return { chapterId: owningChapterId ?? audience.chapterIds[0] ?? null };
    case 'multi_chapter':
      return { chapterId: null, chapterIds: [...audience.chapterIds] };
  }
}

export function announcementTarget(
  post: Pick<Announcement, 'audience' | 'chapterId'>,
): PolicyTarget {
  return audienceTarget(post.audience, post.chapterId);
}

export function eventTarget(event: Pick<Event, 'scope' | 'chapterId'>): PolicyTarget {
  return event.scope === 'national' || event.chapterId === null
    ? { chapterId: null, level: 'national' }
    : { chapterId: event.chapterId };
}

export function resourceTarget(resource: Pick<Resource, 'chapterId'>): PolicyTarget {
  return resource.chapterId === null
    ? { chapterId: null, level: 'national' }
    : { chapterId: resource.chapterId };
}

/** National and Europe content addresses the whole organisation; the rest names chapters. */
function isOrganisationWide(scope: AudienceScope): boolean {
  return scope === 'national' || scope === 'europe';
}

/**
 * Read access to audience-addressed content: national (and Europe) content is readable with the
 * permission at any scope; chapter / multi-chapter content needs a grant covering at least ONE
 * addressed chapter.
 */
function canReadAddressed(
  subject: Subject,
  permission: Permission,
  scope: AudienceScope,
  chapterIds: ID[],
  now: Date,
): boolean {
  if (isOrganisationWide(scope)) return can(subject, permission, undefined, now);
  return chapterIds.some((chapterId) => can(subject, permission, { chapterId }, now));
}

/**
 * "Leadership" audience = subjects who can author content or run events for the addressed
 * chapter(s); for national leadership content, anyone holding those permissions anywhere.
 */
/**
 * "Holds an office" probe (M2i.6). `post.create`, `post.update` and `post.submit` are now also held
 * by every member type (open feed), so they no longer tell an officer from a member. Exactly the
 * roles that hold `post.create` hold `translation.create`, and no member type does, so it stands
 * for "has an office that writes posts". Mirrored in SQL by `app.is_leadership_for` and the
 * draft and visibility rules of band 98.
 */
export const OFFICE_PERMISSION: Permission = 'translation.create';

export function isLeadershipFor(
  subject: Subject | null | undefined,
  scope: AudienceScope,
  chapterIds: ID[],
  now: Date = clock.now(),
): boolean {
  if (!subject) return false;
  const leaderPerms: Permission[] = [OFFICE_PERMISSION, 'event.create'];
  if (isOrganisationWide(scope)) return canAny(subject, leaderPerms, undefined, now);
  return chapterIds.some((chapterId) => canAny(subject, leaderPerms, { chapterId }, now));
}

// ---------------------------------------------------------------------------------------------
// Announcements (Draft → Submitted → Published → Archived; Submitted → Draft on return/withdraw)
// ---------------------------------------------------------------------------------------------

type PostLike = Pick<Announcement, 'status' | 'audience' | 'chapterId' | 'authorId'>;

export function canCreateAnnouncement(
  subject: Subject | null | undefined,
  audience?: Audience,
  now: Date = clock.now(),
): boolean {
  return can(subject, 'post.create', audience ? audienceTarget(audience) : undefined, now);
}

export function canEditAnnouncement(
  subject: Subject | null | undefined,
  post: PostLike,
  now: Date = clock.now(),
): boolean {
  if (!subject) return false;
  const target = announcementTarget(post);
  switch (post.status) {
    case 'draft':
      // An officer edits any draft of the audience; a member only the own (M2i.6).
      return (
        (can(subject, 'post.update', target, now) &&
          (post.authorId === subject.userId || can(subject, OFFICE_PERMISSION, target, now))) ||
        can(subject, 'post.publish', target, now)
      );
    case 'submitted':
      return can(subject, 'post.approve', target, now);
    case 'published':
      return can(subject, 'post.publish', target, now);
    case 'archived':
      return false;
  }
}

export function canSubmitAnnouncement(
  subject: Subject | null | undefined,
  post: PostLike,
  now: Date = clock.now(),
): boolean {
  if (!subject || post.status !== 'draft') return false;
  const target = announcementTarget(post);
  // An officer submits any draft of the audience; a member only the own (M2i.6).
  return (
    can(subject, 'post.submit', target, now) &&
    (post.authorId === subject.userId || can(subject, OFFICE_PERMISSION, target, now))
  );
}

export function canWithdrawAnnouncement(
  subject: Subject | null | undefined,
  post: PostLike,
  now: Date = clock.now(),
): boolean {
  return (
    !!subject &&
    post.status === 'submitted' &&
    post.authorId === subject.userId &&
    can(subject, 'post.submit', announcementTarget(post), now)
  );
}

export function canPublishAnnouncement(
  subject: Subject | null | undefined,
  post: PostLike,
  now: Date = clock.now(),
): boolean {
  const target = announcementTarget(post);
  if (post.status === 'draft') return can(subject, 'post.publish', target, now);
  if (post.status === 'submitted') {
    return can(subject, 'post.publish', target, now) && can(subject, 'post.approve', target, now);
  }
  return false;
}

export function canReturnAnnouncementToDraft(
  subject: Subject | null | undefined,
  post: PostLike,
  now: Date = clock.now(),
): boolean {
  return post.status === 'submitted' && can(subject, 'post.approve', announcementTarget(post), now);
}

export function canArchiveAnnouncement(
  subject: Subject | null | undefined,
  post: PostLike,
  now: Date = clock.now(),
): boolean {
  return post.status === 'published' && can(subject, 'post.archive', announcementTarget(post), now);
}

export function canRestoreAnnouncement(
  subject: Subject | null | undefined,
  post: PostLike,
  now: Date = clock.now(),
): boolean {
  return post.status === 'archived' && can(subject, 'post.archive', announcementTarget(post), now);
}

/** Status reached by each workflow action. */
export const ANNOUNCEMENT_TRANSITIONS: Record<
  AnnouncementAction,
  { from: AnnouncementStatus[]; to: AnnouncementStatus | null }
> = {
  edit: { from: ['draft', 'submitted', 'published'], to: null },
  submit: { from: ['draft'], to: 'submitted' },
  withdraw: { from: ['submitted'], to: 'draft' },
  publish: { from: ['draft', 'submitted'], to: 'published' },
  return_to_draft: { from: ['submitted'], to: 'draft' },
  archive: { from: ['published'], to: 'archived' },
  restore: { from: ['archived'], to: 'draft' },
};

/**
 * Signing a published post off for the public site (docs/BRIEF.md: nothing published by a member
 * under 18 reaches the public site without an adult approving it). The approver is an adult who may
 * approve posts for the audience. Ages are private, so the caller (the server) says whether the
 * subject is an adult.
 */
export function canApprovePublicMirror(
  subject: Subject | null | undefined,
  post: PostLike & Pick<Announcement, 'publicMirror'>,
  subjectIsAdult: boolean,
  now: Date = clock.now(),
): boolean {
  return (
    subjectIsAdult &&
    post.status === 'published' &&
    post.publicMirror.requested &&
    post.publicMirror.approvedBy === null &&
    can(subject, 'post.approve', announcementTarget(post), now)
  );
}

/** Workflow actions the subject may perform on this announcement right now. */
export function allowedAnnouncementTransitions(
  subject: Subject | null | undefined,
  post: PostLike,
  now: Date = clock.now(),
): AnnouncementAction[] {
  const checks: Array<[AnnouncementAction, boolean]> = [
    ['edit', canEditAnnouncement(subject, post, now)],
    ['submit', canSubmitAnnouncement(subject, post, now)],
    ['withdraw', canWithdrawAnnouncement(subject, post, now)],
    ['publish', canPublishAnnouncement(subject, post, now)],
    ['return_to_draft', canReturnAnnouncementToDraft(subject, post, now)],
    ['archive', canArchiveAnnouncement(subject, post, now)],
    ['restore', canRestoreAnnouncement(subject, post, now)],
  ];
  return checks.filter(([, ok]) => ok).map(([action]) => action);
}

export function canViewAnnouncement(
  subject: Subject | null | undefined,
  post: PostLike,
  now: Date = clock.now(),
): boolean {
  if (!subject) return false;
  if (post.status !== 'published') {
    // Mirrors app.can_view_post_row: independent of the status, over the post's audience.
    if (post.authorId === subject.userId && subject.accountStatus === 'active') return true;
    const target = announcementTarget(post);
    return (
      (can(subject, 'post.update', target, now) && can(subject, OFFICE_PERMISSION, target, now)) ||
      can(subject, 'post.publish', target, now) ||
      can(subject, 'post.approve', target, now) ||
      can(subject, 'post.archive', target, now)
    );
  }
  const { scope, chapterIds, visibility } = post.audience;
  if (!canReadAddressed(subject, 'feed.read', scope, chapterIds, now)) return false;
  return visibility === 'all_members' || isLeadershipFor(subject, scope, chapterIds, now);
}

// ---------------------------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------------------------

export type EventLike = Pick<Event, 'status' | 'scope' | 'chapterId' | 'participantVisibility'> & {
  /** `null` when the database hides the person of a member-added event from the viewer. */
  organizerId: ID | null;
  /** Only the open-event rules read these two (M2i). */
  createdBy?: ID | null;
  addedByMember?: boolean;
};

export function canCreateEvent(
  subject: Subject | null | undefined,
  target?: { scope: Event['scope']; chapterId: ID | null },
  now: Date = clock.now(),
): boolean {
  return can(subject, 'event.create', target ? eventTarget(target) : undefined, now);
}

export function canManageEvent(
  subject: Subject | null | undefined,
  event: EventLike,
  now: Date = clock.now(),
): boolean {
  return event.status !== 'cancelled' && can(subject, 'event.update', eventTarget(event), now);
}

/**
 * The creator's own rights on an event a member added (M2i, `update_event` and `cancel_event`):
 * the viewer created it and still holds `event.add` in its chapter. A creator who lost the
 * permission (moved chapter, suspended, parent type) is refused. Managers use `canManageEvent`.
 */
export function isOwnOpenEvent(
  subject: Subject | null | undefined,
  event: EventLike,
  now: Date = clock.now(),
): boolean {
  return (
    !!subject &&
    event.addedByMember === true &&
    event.createdBy === subject.userId &&
    event.chapterId !== null &&
    can(subject, 'event.add', { chapterId: event.chapterId }, now)
  );
}

/** Edit: a manager, or the creator of an open-added event that is not cancelled. */
export function canEditEvent(
  subject: Subject | null | undefined,
  event: EventLike,
  now: Date = clock.now(),
): boolean {
  return (
    canManageEvent(subject, event, now) ||
    (event.status !== 'cancelled' && isOwnOpenEvent(subject, event, now))
  );
}

/** Cancel: a canceller, or the creator of a published open-added event. */
export function canCancelOwnOrAnyEvent(
  subject: Subject | null | undefined,
  event: EventLike,
  now: Date = clock.now(),
): boolean {
  return (
    canCancelEvent(subject, event, now) ||
    (event.status === 'published' && isOwnOpenEvent(subject, event, now))
  );
}

/** Completing a placeholder event (M2i): `event.details.fill` where the event is, and it still needs its details. */
export function canFillEventDetails(
  subject: Subject | null | undefined,
  event: EventLike & { needsDetails?: boolean },
  now: Date = clock.now(),
): boolean {
  return (
    event.needsDetails === true &&
    event.status !== 'cancelled' &&
    can(subject, 'event.details.fill', eventTarget(event), now)
  );
}

/** Publishing a draft event is its approval (docs/ROLES-AND-PERMISSIONS.md §4 "Approve chapter event"). */
export function canPublishEvent(
  subject: Subject | null | undefined,
  event: EventLike,
  now: Date = clock.now(),
): boolean {
  return event.status === 'draft' && can(subject, 'event.approve', eventTarget(event), now);
}

/** Publishing a new event straight from the form needs approval on the chosen target. */
export function canPublishNewEvent(
  subject: Subject | null | undefined,
  target: { scope: Event['scope']; chapterId: ID | null },
  now: Date = clock.now(),
): boolean {
  return can(subject, 'event.approve', eventTarget(target), now);
}

export function canCancelEvent(
  subject: Subject | null | undefined,
  event: EventLike,
  now: Date = clock.now(),
): boolean {
  return event.status === 'published' && can(subject, 'event.cancel', eventTarget(event), now);
}

export function canViewEvent(
  subject: Subject | null | undefined,
  event: EventLike,
  now: Date = clock.now(),
): boolean {
  if (!subject) return false;
  if (event.status === 'draft') return can(subject, 'event.update', eventTarget(event), now);
  return event.scope === 'national' || event.chapterId === null
    ? can(subject, 'event.read', undefined, now)
    : can(subject, 'event.read', { chapterId: event.chapterId }, now);
}

/** RSVP permission only — deadline/capacity rules live in '@/domain/rules'. */
export function canRsvp(
  subject: Subject | null | undefined,
  event: EventLike,
  now: Date = clock.now(),
): boolean {
  return (
    !!subject &&
    event.status === 'published' &&
    canViewEvent(subject, event, now) &&
    can(subject, 'event.rsvp', { ownerId: subject.userId }, now)
  );
}

/**
 * Participant list: always for holders of event.participants.read in scope; otherwise only when
 * the event's participantVisibility is 'members' and the subject can see the event.
 */
export function canViewParticipants(
  subject: Subject | null | undefined,
  event: EventLike,
  now: Date = clock.now(),
): boolean {
  if (!subject) return false;
  if (can(subject, 'event.participants.read', eventTarget(event), now)) return true;
  return event.participantVisibility === 'members' && canViewEvent(subject, event, now);
}

export function canViewAttendance(
  subject: Subject | null | undefined,
  event: EventLike,
  now: Date = clock.now(),
): boolean {
  return can(subject, 'attendance.read', eventTarget(event), now);
}

export function canManageAttendance(
  subject: Subject | null | undefined,
  event: EventLike,
  now: Date = clock.now(),
): boolean {
  return event.status === 'published' && can(subject, 'attendance.manage', eventTarget(event), now);
}

export function canViewEventNotes(
  subject: Subject | null | undefined,
  event: EventLike,
  now: Date = clock.now(),
): boolean {
  if (!subject) return false;
  return (
    event.organizerId === subject.userId || can(subject, 'event.update', eventTarget(event), now)
  );
}

// ---------------------------------------------------------------------------------------------
// Resources
// ---------------------------------------------------------------------------------------------

type ResourceLike = Pick<Resource, 'chapterId' | 'status' | 'visibility'> &
  Partial<Pick<Resource, 'category'>>;

export function canViewResource(
  subject: Subject | null | undefined,
  resource: ResourceLike,
  now: Date = clock.now(),
): boolean {
  if (!subject) return false;
  const target = resourceTarget(resource);
  if (resource.status === 'archived') return can(subject, 'resource.archive', target, now);
  const scope = resource.chapterId === null ? 'national' : 'chapter';
  const chapterIds = resource.chapterId === null ? [] : [resource.chapterId];
  if (!canReadAddressed(subject, 'resource.read', scope, chapterIds, now)) return false;
  // Rituals are restricted (and watermarked per reader on download in production).
  if (
    resource.category === 'rituals' &&
    !canReadAddressed(subject, 'ritual.read', scope, chapterIds, now)
  ) {
    return false;
  }
  return resource.visibility === 'all_members' || isLeadershipFor(subject, scope, chapterIds, now);
}

export function canUploadResource(
  subject: Subject | null | undefined,
  chapterId?: ID | null,
  now: Date = clock.now(),
): boolean {
  if (chapterId === undefined) return can(subject, 'resource.upload', undefined, now);
  return can(subject, 'resource.upload', resourceTarget({ chapterId }), now);
}

export function canManageResource(
  subject: Subject | null | undefined,
  resource: Pick<Resource, 'chapterId'>,
  action: 'update' | 'archive',
  now: Date = clock.now(),
): boolean {
  return can(
    subject,
    action === 'update' ? 'resource.update' : 'resource.archive',
    resourceTarget(resource),
    now,
  );
}

// ---------------------------------------------------------------------------------------------
// Members & chapters
// ---------------------------------------------------------------------------------------------

interface MemberRef {
  userId: ID;
  chapterId: ID;
}

/** Restricted fields (email, phone, birth date, address): self, or member.profile.read covering the member. */
export function canViewMemberPrivateFields(
  subject: Subject | null | undefined,
  member: MemberRef,
  now: Date = clock.now(),
): boolean {
  if (!subject) return false;
  if (member.userId === subject.userId) return true;
  return can(
    subject,
    'member.profile.read',
    { chapterId: member.chapterId, ownerId: member.userId },
    now,
  );
}

export function canEditMemberProfile(
  subject: Subject | null | undefined,
  member: MemberRef,
  now: Date = clock.now(),
): boolean {
  return can(
    subject,
    'member.profile.update',
    { chapterId: member.chapterId, ownerId: member.userId },
    now,
  );
}

/** Administrator verification of a pending account against the member list (never your own). */
export function canVerifyAccount(
  subject: Subject | null | undefined,
  member: MemberRef,
  now: Date = clock.now(),
): boolean {
  return (
    !!subject &&
    member.userId !== subject.userId &&
    can(subject, 'account.verify', { chapterId: member.chapterId }, now)
  );
}

/**
 * Invite someone to join a chapter (docs/ROADMAP.md §4: "Administrator and officer invitations").
 * Whoever manages that chapter's roster or approves new accounts may invite.
 */
export function canInvite(
  subject: Subject | null | undefined,
  chapterId: ID,
  now: Date = clock.now(),
): boolean {
  const target = { chapterId };
  return (
    can(subject, 'member.access.manage', target, now) || can(subject, 'account.verify', target, now)
  );
}

/** Whether `subject` may invite to any chapter at all (navigation, empty states). */
export function canInviteAnywhere(
  subject: Subject | null | undefined,
  now: Date = clock.now(),
): boolean {
  return canAny(subject, ['member.access.manage', 'account.verify'], undefined, now);
}

/** An invitation from this subject opens the account without a separate verification step. */
export function invitationIsPreApproved(
  subject: Subject | null | undefined,
  chapterId: ID,
  now: Date = clock.now(),
): boolean {
  return can(subject, 'account.verify', { chapterId }, now);
}

/** Pay dues or event costs for a member: yourself, or (parents) a linked child. Phase 2. */
export function canPayFor(
  subject: Subject | null | undefined,
  memberUserId: ID,
  now: Date = clock.now(),
): boolean {
  return can(subject, 'payment.pay', { ownerId: memberUserId }, now);
}

/** Activate / suspend an account (never your own). */
export function canManageMember(
  subject: Subject | null | undefined,
  member: MemberRef,
  now: Date = clock.now(),
): boolean {
  return (
    !!subject &&
    member.userId !== subject.userId &&
    can(subject, 'member.access.manage', { chapterId: member.chapterId }, now)
  );
}

/**
 * May `subject` move `member` to `nextStatus`? One predicate for the roster buttons and the
 * repository. Combines: the transition table (domain/rules/memberStatus), never yourself, the
 * permission for the member's chapter (`account.verify` for pending rows, `member.access.manage`
 * otherwise) and the rank rule: chapter staff may only act on people who hold a strictly lower
 * role rank than their own highest role (`assignments` are the target's active role assignments;
 * every one of the subject's roles counts, not just the first). Only `system.manage` skips the rank
 * rule and may leave `expelled`, as `set_member_status` does (alignment A1, A2); a national
 * `member.access.manage` holder obeys the rank rule like everyone else.
 */
export function canChangeMemberStatus(
  subject: Subject | null | undefined,
  member: MemberRef & { status: AccountStatus },
  assignments: ReadonlyArray<{ role: Role }>,
  nextStatus: AccountStatus,
  now: Date = clock.now(),
): boolean {
  if (!subject || member.userId === subject.userId) return false;
  const national = can(subject, 'system.manage', undefined, now);
  const verifier = canVerifyAccount(subject, member, now);
  if (!isStatusTransitionAllowed(member.status, nextStatus, { national, verifier })) return false;
  if (!canManageMember(subject, member, now)) return false;
  return national || maxRoleRank(assignments) < maxRoleRank(subject.roles);
}

/** Privacy-safe directory (name, photo, chapter, position, contact action). */
export function canViewDirectory(
  subject: Subject | null | undefined,
  chapterId: ID,
  now: Date = clock.now(),
): boolean {
  return can(subject, 'chapter.read', { chapterId }, now);
}

/** Staff roster (roles, account status — still no contact data). */
export function canViewRoster(
  subject: Subject | null | undefined,
  chapterId: ID,
  now: Date = clock.now(),
): boolean {
  return can(subject, 'chapter.directory.read', { chapterId }, now);
}

export function canUpdateChapter(
  subject: Subject | null | undefined,
  chapterId: ID,
  now: Date = clock.now(),
): boolean {
  return can(subject, 'chapter.update', { chapterId }, now);
}

export function canReadAuditFor(
  subject: Subject | null | undefined,
  chapterId: ID | null,
  now: Date = clock.now(),
): boolean {
  return chapterId === null
    ? can(subject, 'audit.read.national', undefined, now)
    : can(subject, 'audit.read.chapter', { chapterId }, now) ||
        can(subject, 'audit.read.national', undefined, now);
}

// ---------------------------------------------------------------------------------------------
// Roles, special assignments & escalation prevention
// ---------------------------------------------------------------------------------------------

export type AssignRoleDenial =
  | 'missing_permission'
  | 'scope_not_covered'
  | 'scope_not_allowed_for_role'
  | 'escalation'
  | 'self_assignment'
  | 'target_outranks';

export interface AssignRoleCheck {
  allowed: boolean;
  reason?: AssignRoleDenial;
}

function holdsAtScope(subject: Subject, permission: Permission, scope: Scope, now: Date): boolean {
  const chapterLevel = scope.level === 'chapter' || scope.level === 'multi_chapter';
  return effectivePermissions(subject, now).some(
    (g) =>
      g.permission === permission &&
      !(g.nationalOnly && chapterLevel) &&
      scopeContains(g.scope, scope),
  );
}

/**
 * Can the subject assign `targetRole` at `targetScope`?
 * Prevents privilege escalation: you need role.assign covering the scope, the scope must be valid
 * for the role, every permission the role would grant at that scope must already be yours at an
 * equal or wider scope, the role must rank below your highest (unless you hold role.assign at
 * system scope), and you cannot change your own roles or those of someone who outranks you.
 * In the brief only system administrators hold role.assign; the checks keep that safe if it changes.
 */
export function checkAssignRole(
  subject: Subject | null | undefined,
  targetRole: Role,
  targetScope: Scope,
  targetUser?: { userId: ID; currentRoles?: readonly Role[] },
  now: Date = clock.now(),
): AssignRoleCheck {
  if (!subject || !can(subject, 'role.assign', undefined, now))
    return { allowed: false, reason: 'missing_permission' };
  if (targetUser && targetUser.userId === subject.userId)
    return { allowed: false, reason: 'self_assignment' };
  const scope = normalizeScope(targetScope);
  const definition = ROLE_DEFINITIONS[targetRole];
  if (!definition.allowedScopeLevels.includes(scope.level)) {
    return { allowed: false, reason: 'scope_not_allowed_for_role' };
  }
  if (
    (scope.level === 'chapter' || scope.level === 'multi_chapter') &&
    (scope.chapterIds?.length ?? 0) === 0
  ) {
    return { allowed: false, reason: 'scope_not_allowed_for_role' };
  }
  if (scope.level === 'chapter' && (scope.chapterIds?.length ?? 0) !== 1) {
    return { allowed: false, reason: 'scope_not_allowed_for_role' };
  }
  if (!holdsAtScope(subject, 'role.assign', scope, now))
    return { allowed: false, reason: 'scope_not_covered' };

  const systemAssigner = holdsAtScope(subject, 'role.assign', { level: 'system' }, now);
  const subjectRank = maxRoleRank(subject.roles);
  if (!systemAssigner) {
    if (roleRank(targetRole) >= subjectRank) return { allowed: false, reason: 'escalation' };
    const targetRank = maxRoleRank((targetUser?.currentRoles ?? []).map((role) => ({ role })));
    if (targetRank >= subjectRank) return { allowed: false, reason: 'target_outranks' };
  }
  const homeChapter = scope.chapterIds?.[0] ?? subject.homeChapterId;
  const exceeds = definition.grants.some((g) => {
    const resolved = resolveGrantScope(g.scope, scope, homeChapter);
    if (resolved.level === 'self') return !can(subject, g.permission, undefined, now);
    return !holdsAtScope(subject, g.permission, resolved, now);
  });
  if (exceeds) return { allowed: false, reason: 'escalation' };
  return { allowed: true };
}

export function canAssignRole(
  subject: Subject | null | undefined,
  targetRole: Role,
  targetScope: Scope,
  targetUser?: { userId: ID; currentRoles?: readonly Role[] },
  now: Date = clock.now(),
): boolean {
  return checkAssignRole(subject, targetRole, targetScope, targetUser, now).allowed;
}

/** Roles the subject could assign at the given scope (for pickers). */
export function assignableRoles(
  subject: Subject | null | undefined,
  targetScope: Scope,
  now: Date = clock.now(),
): Role[] {
  return (Object.keys(ROLE_DEFINITIONS) as Role[]).filter((role) =>
    canAssignRole(subject, role, targetScope, undefined, now),
  );
}

/** Special (time-boxed) permission: you can only grant what you hold yourself, within your role.assign scope. */
export function canCreateSpecialAssignment(
  subject: Subject | null | undefined,
  permission: Permission,
  scope: Scope,
  targetUserId: ID,
  now: Date = clock.now(),
): boolean {
  if (!subject || targetUserId === subject.userId) return false;
  if (!isSpecialAssignable(permission)) return false;
  const normalized = normalizeScope(scope);
  if (!PERMISSION_CATALOGUE[permission].scopeLevels.includes(normalized.level)) return false;
  if (normalized.level === 'self') {
    return (
      holdsAtScope(
        subject,
        'role.assign',
        { level: 'chapter', chapterIds: [subject.homeChapterId] },
        now,
      ) && can(subject, permission, undefined, now)
    );
  }
  return (
    holdsAtScope(subject, 'role.assign', normalized, now) &&
    holdsAtScope(subject, permission, normalized, now)
  );
}

export function canRevokeSpecialAssignment(
  subject: Subject | null | undefined,
  sa: SpecialAssignment,
  now: Date = clock.now(),
): boolean {
  if (!subject) return false;
  if (sa.revokedAt) return false;
  const scope = normalizeScope(sa.scope);
  return scope.level === 'self'
    ? can(subject, 'role.assign', undefined, now)
    : holdsAtScope(subject, 'role.assign', scope, now);
}

export function canManageMappings(
  subject: Subject | null | undefined,
  now: Date = clock.now(),
): boolean {
  return can(subject, 'role.mapping.manage', undefined, now);
}

// ---------------------------------------------------------------------------------------------
// Scope options for pickers
// ---------------------------------------------------------------------------------------------

export interface ScopeOptions {
  /** National (whole-organisation) target allowed. */
  national: boolean;
  /** Chapters the subject may target. */
  chapterIds: ID[];
  /** Multi-chapter targeting possible (2+ chapters available). */
  multiChapter: boolean;
}

/**
 * Which audiences/scopes the subject may target with `permission` (default post.create).
 * Pass all known chapter ids so national-scope holders get every chapter as an option.
 */
export function allowedScopesFor(
  subject: Subject | null | undefined,
  permission: Permission = 'post.create',
  allChapterIds: ID[] = [],
  now: Date = clock.now(),
): ScopeOptions {
  if (!subject) return { national: false, chapterIds: [], multiChapter: false };
  const grants = effectivePermissions(subject, now).filter((g) => g.permission === permission);
  let national = false;
  const chapters = new Set<ID>();
  for (const g of grants) {
    if (g.scope.level === 'national' || g.scope.level === 'system') {
      national = true;
      if (!g.nationalOnly) allChapterIds.forEach((id) => chapters.add(id));
    } else if (g.scope.level === 'chapter' || g.scope.level === 'multi_chapter') {
      (g.scope.chapterIds ?? []).forEach((id) => chapters.add(id));
    }
  }
  const chapterIds =
    allChapterIds.length > 0 ? allChapterIds.filter((id) => chapters.has(id)) : [...chapters];
  return { national, chapterIds, multiChapter: chapterIds.length > 1 };
}
