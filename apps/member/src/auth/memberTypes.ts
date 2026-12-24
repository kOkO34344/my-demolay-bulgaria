import { MEMBER_TYPES, type MemberType, type Permission, type PermissionGrant } from '@/domain';

export { MEMBER_TYPES, type MemberType };

/**
 * Member type governs what a person SEES (docs/ROLES-AND-PERMISSIONS.md §2). These base grants
 * apply to everyone of the type, with or without roles; chapter-level grants resolve to the
 * person's home chapter. A person with no role reads everything and publishes nothing (§5).
 */

const READ: Permission[] = ['feed.read', 'event.read', 'resource.read', 'ritual.read'];

const PERSONAL: PermissionGrant[] = [
  { permission: 'member.profile.read', scope: 'self' },
  { permission: 'member.profile.update', scope: 'self' },
  { permission: 'notification.read', scope: 'self' },
  { permission: 'helpdesk.create', scope: 'self' },
];

/** Active members, seniors and advisors: read everything, use the directory, RSVP, pay own dues. */
const MEMBER_BASE: PermissionGrant[] = [
  ...READ.map((permission): PermissionGrant => ({ permission, scope: 'chapter' })),
  { permission: 'chapter.read', scope: 'chapter' },
  { permission: 'event.rsvp', scope: 'self' },
  { permission: 'payment.pay', scope: 'self' },
  ...PERSONAL,
];

/**
 * Parents: feed, calendar, documents, rituals and library; payments for their linked children.
 * Never the directory. Posting only through submit-for-approval (M2i.6, `FEED_POST_GRANTS`).
 */
const PARENT_BASE: PermissionGrant[] = [
  ...READ.map((permission): PermissionGrant => ({ permission, scope: 'chapter' })),
  { permission: 'payment.pay', scope: 'self', linked: true },
  ...PERSONAL,
];

/**
 * Open calendar (M2i): active members and advisors add events to the own chapter's calendar
 * (`event.add`, home chapter). Seniors only through an office; parents never.
 */
const ADD_EVENT_GRANT: PermissionGrant = { permission: 'event.add', scope: 'chapter' };

/**
 * Open feed (M2i.6, owner 2026-12-22, Q15): every member type may write a post for the own chapter
 * (a parent's chapter is the linked child's). Never publish or approve: the post goes through
 * submit-for-approval like any other non-publisher's (DECISIONS D1).
 */
const FEED_POST_GRANTS: PermissionGrant[] = (
  ['post.create', 'post.update', 'post.submit'] as const
).map((permission): PermissionGrant => ({ permission, scope: 'chapter' }));

/**
 * Library submissions and the parents section (M2g, Decisions 7, 11 and 18): every member type may
 * submit to the library (always pending; a parent only into the parents section, which SQL enforces)
 * and read the parents' feed and library. Only parents post to the parents' feed.
 */
const SUBMIT_GRANT: PermissionGrant = { permission: 'resource.submit', scope: 'chapter' };
const PARENTS_READ_GRANT: PermissionGrant = { permission: 'parents.read', scope: 'chapter' };
const PARENTS_POST_GRANT: PermissionGrant = { permission: 'parents.post', scope: 'chapter' };

export const MEMBER_TYPE_GRANTS: Record<MemberType, PermissionGrant[]> = {
  active: [...MEMBER_BASE, ADD_EVENT_GRANT, ...FEED_POST_GRANTS, SUBMIT_GRANT, PARENTS_READ_GRANT],
  senior: [...MEMBER_BASE, ...FEED_POST_GRANTS, SUBMIT_GRANT, PARENTS_READ_GRANT],
  advisor: [...MEMBER_BASE, ADD_EVENT_GRANT, ...FEED_POST_GRANTS, SUBMIT_GRANT, PARENTS_READ_GRANT],
  parent: [
    ...PARENT_BASE,
    ...FEED_POST_GRANTS,
    SUBMIT_GRANT,
    PARENTS_READ_GRANT,
    PARENTS_POST_GRANT,
  ],
};

export function isMemberType(value: unknown): value is MemberType {
  return typeof value === 'string' && (MEMBER_TYPES as readonly string[]).includes(value);
}

/** Member types that carry a DeMolay International member id. */
export function requiresDemId(memberType: MemberType): boolean {
  return memberType !== 'parent';
}
