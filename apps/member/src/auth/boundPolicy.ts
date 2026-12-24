import type {
  AccountStatus,
  Announcement,
  Audience,
  AudienceScope,
  Event,
  ID,
  Permission,
  PolicyTarget,
  Resource,
  Role,
  Scope,
  SpecialAssignment,
  Subject,
} from '@/domain';
import type { RouteId } from '@/lib/routes';

import * as policy from './policy';
import type { EventLike } from './policy';
import {
  canAccessRoute,
  visibleAdminTabs,
  visibleNavItems,
  type NavPlacement,
} from './routeAccess';

type PostLike = Pick<Announcement, 'status' | 'audience' | 'chapterId' | 'authorId'>;
type ResourceLike = Pick<Resource, 'chapterId' | 'status' | 'visibility'>;
interface MemberRef {
  userId: ID;
  chapterId: ID;
}

/** All policy helpers bound to one subject (null = signed out → everything false). */
export function bindPolicy(subject: Subject | null) {
  return {
    subject,
    can: (permission: Permission, target?: PolicyTarget) => policy.can(subject, permission, target),
    canAny: (permissions: readonly Permission[], target?: PolicyTarget) =>
      policy.canAny(subject, permissions, target),
    canAccessRoute: (routeId: RouteId) => canAccessRoute(subject, routeId),
    visibleNavItems: (placement?: NavPlacement) => visibleNavItems(subject, placement),
    visibleAdminTabs: () => visibleAdminTabs(subject),
    effectivePermissions: () => (subject ? policy.effectivePermissions(subject) : []),
    // announcements
    canCreateAnnouncement: (audience?: Audience) => policy.canCreateAnnouncement(subject, audience),
    canViewAnnouncement: (post: PostLike) => policy.canViewAnnouncement(subject, post),
    canEditAnnouncement: (post: PostLike) => policy.canEditAnnouncement(subject, post),
    canSubmitAnnouncement: (post: PostLike) => policy.canSubmitAnnouncement(subject, post),
    canWithdrawAnnouncement: (post: PostLike) => policy.canWithdrawAnnouncement(subject, post),
    canPublishAnnouncement: (post: PostLike) => policy.canPublishAnnouncement(subject, post),
    canReturnAnnouncementToDraft: (post: PostLike) =>
      policy.canReturnAnnouncementToDraft(subject, post),
    canArchiveAnnouncement: (post: PostLike) => policy.canArchiveAnnouncement(subject, post),
    canRestoreAnnouncement: (post: PostLike) => policy.canRestoreAnnouncement(subject, post),
    allowedAnnouncementTransitions: (post: PostLike) =>
      policy.allowedAnnouncementTransitions(subject, post),
    // events
    canCreateEvent: (target?: { scope: Event['scope']; chapterId: ID | null }) =>
      policy.canCreateEvent(subject, target),
    canPublishNewEvent: (target: { scope: Event['scope']; chapterId: ID | null }) =>
      policy.canPublishNewEvent(subject, target),
    canViewEvent: (event: EventLike) => policy.canViewEvent(subject, event),
    canManageEvent: (event: EventLike) => policy.canManageEvent(subject, event),
    canPublishEvent: (event: EventLike) => policy.canPublishEvent(subject, event),
    canCancelEvent: (event: EventLike) => policy.canCancelEvent(subject, event),
    canEditEvent: (event: EventLike) => policy.canEditEvent(subject, event),
    canCancelOwnOrAnyEvent: (event: EventLike) => policy.canCancelOwnOrAnyEvent(subject, event),
    isOwnOpenEvent: (event: EventLike) => policy.isOwnOpenEvent(subject, event),
    canFillEventDetails: (event: EventLike & { needsDetails?: boolean }) =>
      policy.canFillEventDetails(subject, event),
    canRsvp: (event: EventLike) => policy.canRsvp(subject, event),
    canViewParticipants: (event: EventLike) => policy.canViewParticipants(subject, event),
    canViewAttendance: (event: EventLike) => policy.canViewAttendance(subject, event),
    canManageAttendance: (event: EventLike) => policy.canManageAttendance(subject, event),
    canViewEventNotes: (event: EventLike) => policy.canViewEventNotes(subject, event),
    // resources
    canViewResource: (resource: ResourceLike) => policy.canViewResource(subject, resource),
    canUploadResource: (chapterId?: ID | null) => policy.canUploadResource(subject, chapterId),
    canManageResource: (resource: Pick<Resource, 'chapterId'>, action: 'update' | 'archive') =>
      policy.canManageResource(subject, resource, action),
    // members & chapters
    canViewMemberPrivateFields: (member: MemberRef) =>
      policy.canViewMemberPrivateFields(subject, member),
    canEditMemberProfile: (member: MemberRef) => policy.canEditMemberProfile(subject, member),
    canInvite: (chapterId: ID) => policy.canInvite(subject, chapterId),
    canInviteAnywhere: () => policy.canInviteAnywhere(subject),
    canManageMember: (member: MemberRef) => policy.canManageMember(subject, member),
    canChangeMemberStatus: (
      member: MemberRef & { status: AccountStatus },
      assignments: ReadonlyArray<{ role: Role }>,
      nextStatus: AccountStatus,
    ) => policy.canChangeMemberStatus(subject, member, assignments, nextStatus),
    canViewDirectory: (chapterId: ID) => policy.canViewDirectory(subject, chapterId),
    canViewRoster: (chapterId: ID) => policy.canViewRoster(subject, chapterId),
    canUpdateChapter: (chapterId: ID) => policy.canUpdateChapter(subject, chapterId),
    canReadAuditFor: (chapterId: ID | null) => policy.canReadAuditFor(subject, chapterId),
    // roles
    checkAssignRole: (
      role: Role,
      scope: Scope,
      targetUser?: { userId: ID; currentRoles?: readonly Role[] },
    ) => policy.checkAssignRole(subject, role, scope, targetUser),
    canAssignRole: (
      role: Role,
      scope: Scope,
      targetUser?: { userId: ID; currentRoles?: readonly Role[] },
    ) => policy.canAssignRole(subject, role, scope, targetUser),
    assignableRoles: (scope: Scope) => policy.assignableRoles(subject, scope),
    canCreateSpecialAssignment: (permission: Permission, scope: Scope, targetUserId: ID) =>
      policy.canCreateSpecialAssignment(subject, permission, scope, targetUserId),
    canRevokeSpecialAssignment: (sa: SpecialAssignment) =>
      policy.canRevokeSpecialAssignment(subject, sa),
    canManageMappings: () => policy.canManageMappings(subject),
    allowedScopesFor: (permission?: Permission, allChapterIds?: ID[]) =>
      policy.allowedScopesFor(subject, permission, allChapterIds),
    isLeadershipFor: (scope: AudienceScope, chapterIds: ID[]) =>
      policy.isLeadershipFor(subject, scope, chapterIds),
  };
}

export type BoundPolicy = ReturnType<typeof bindPolicy>;
