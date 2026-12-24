import {
  PERMISSIONS,
  ROLES,
  type Permission,
  type PermissionGrant,
  type Role,
  type RoleDefinition,
  type ScopeLevel,
} from '@/domain';
import { labelKeys } from '@/i18n/labels';

export { ROLES, type Role };

/**
 * Role grants — docs/ROLES-AND-PERMISSIONS.md §4, cell for cell, with two deviations (owner answer,
 * docs/DECISIONS.md decision 22): the Executive Officer (EO) and the National Coordinator also hold
 * helpdesk.answer at national scope. Matrix legend → grant scope:
 *   Y (national role) → 'national' (or 'system' for sysadmin); C → 'chapter'; S → post.submit only.
 * Reading (feed, calendar, documents, rituals, directory) comes from the member type
 * (src/auth/memberTypes.ts); national roles widen it to every chapter.
 * Permissions outside the matrix (attendance, translations, notifications, role.read) follow the
 * nearest matrix row and are noted inline. integration.read and integration.manage (registry
 * imports) are outside the matrix too: the Executive Officer (EO) and the National Secretary hold them
 * at national scope (owner answer Q3, docs/DECISIONS.md decision 26); the sysadmin keeps them.
 * The people registry (person.*, wave.manage) is outside the matrix too (owner answers of
 * 2026-12-22): the Executive Officer (EO) reads, edits and reads restricted data, the National
 * Representative reads and reads restricted data, the National Secretary reads, only the sysadmin
 * opens waves, and the Chairman, Master Councillor and Secretary read their own chapter's people
 * who have not signed up (person.chapter.read). src/auth/policy.test.ts pins every cell.
 */

const grant = (
  permission: Permission,
  scope: ScopeLevel,
  options: Pick<PermissionGrant, 'nationalOnly' | 'linked'> = {},
): PermissionGrant => ({ permission, scope, ...options });

const grants = (
  permissions: readonly Permission[],
  scope: ScopeLevel,
  options?: Pick<PermissionGrant, 'nationalOnly'>,
): PermissionGrant[] => permissions.map((p) => grant(p, scope, options));

/** Adds grants by permission (later layers win), preserving catalogue order. */
function compose(...layers: PermissionGrant[][]): PermissionGrant[] {
  const byPermission = new Map<Permission, PermissionGrant>();
  for (const layer of layers) for (const g of layer) byPermission.set(g.permission, g);
  return PERMISSIONS.filter((p) => byPermission.has(p)).map(
    (p) => byPermission.get(p) as PermissionGrant,
  );
}

// ---------------------------------------------------------------------------------------------
// Capabilities = matrix rows
// ---------------------------------------------------------------------------------------------

/** Read row + "Read member directory", widened to every chapter. */
const READ_EVERYWHERE: Permission[] = [
  'feed.read',
  'event.read',
  'resource.read',
  'ritual.read',
  'chapter.read',
  'chapter.directory.read',
];

/** "Publish national post" / "Publish chapter post" (+ translations and notifications for it). */
const PUBLISH: Permission[] = [
  'post.create',
  'post.update',
  'post.submit',
  'post.publish',
  'post.archive',
  'translation.create',
  'notification.send.chapter',
];

/** "S": draft and submit for approval only. */
const SUBMIT: Permission[] = ['post.create', 'post.update', 'post.submit', 'translation.create'];

/** "Approve chapter post" (+ reviewing translations). */
const APPROVE_POSTS: Permission[] = ['post.approve', 'translation.review'];

/** "Create chapter event" (+ running it: participants and attendance). */
const CREATE_EVENTS: Permission[] = [
  'event.create',
  'event.update',
  'event.participants.read',
  'attendance.read',
  'attendance.manage',
];

/**
 * "Add a chapter event" (M2i): every chapter role may add to the own chapter's calendar, with no
 * approval step. It implies neither event.update nor the participant list.
 */
const ADD_EVENT: Permission[] = ['event.add'];

/** "Fill in placeholder events" (M2i): the first of the chapter's officers to save wins. */
const FILL_EVENT_DETAILS: Permission[] = ['event.details.fill'];

/** "Approve chapter event" (publishing and cancelling). */
const APPROVE_EVENTS: Permission[] = ['event.approve', 'event.cancel'];

/** "Upload national document" / "Upload chapter minutes". */
const DOCUMENTS: Permission[] = ['resource.upload', 'resource.update', 'resource.archive'];

/** "Manage chapter roster" (+ contact data and chapter details needed to do it). */
const ROSTER: Permission[] = ['member.access.manage', 'member.profile.read', 'chapter.update'];

/** "Approve new accounts" (+ seeing who holds which role). */
const ACCOUNTS: Permission[] = ['account.verify', 'role.read'];

/** "Send mass email" (+ national in-app notifications). */
const MASS_EMAIL: Permission[] = [
  'email.send.mass',
  'notification.send.national',
  'translation.publish',
];

/**
 * Usage analytics and the parents' feed moderation (M2g Decision 11): the "admins" of the owner's
 * brief are exactly the Executive Officer (EO), the National Representative and the National
 * Secretary, besides the system administrator.
 */
const ADMIN_M2G: Permission[] = ['analytics.read', 'analytics.user.read', 'parents.moderate'];

/** "View all payments and dues". */
const ALL_PAYMENTS: Permission[] = ['payment.read.all', 'payment.read.chapter'];

// ---------------------------------------------------------------------------------------------
// National roles
// ---------------------------------------------------------------------------------------------

/** Executive Officer (EO) and National Representative: identical columns in the matrix. */
const NATIONAL_LEAD = compose(
  grants(READ_EVERYWHERE, 'national'),
  grants(PUBLISH, 'national'),
  grants(APPROVE_POSTS, 'national'),
  grants(CREATE_EVENTS, 'national'),
  grants(APPROVE_EVENTS, 'national'),
  grants(DOCUMENTS, 'national'),
  grants(ACCOUNTS, 'national'),
  grants(ALL_PAYMENTS, 'national'),
  grants(MASS_EMAIL, 'national'),
  grants(ROSTER, 'national'),
  grants(ADMIN_M2G, 'national'),
);

/**
 * Executive Officer (EO): the national lead set plus answering helpdesk tickets (docs/DECISIONS.md,
 * decision 22) and viewing and applying registry imports (integration.*, decision 26).
 */
const EXEC_DIRECTOR = compose(
  NATIONAL_LEAD,
  grants(FILL_EVENT_DETAILS, 'national'),
  [grant('helpdesk.answer', 'national')],
  grants(['integration.read', 'integration.manage'], 'national'),
  grants(['person.read', 'person.restricted.read', 'person.manage'], 'national'),
);

/**
 * National Representative: the national lead set plus reading the people registry, restricted
 * data included (owner answer 2026-12-22; outside the matrix, see docs/DECISIONS.md).
 */
const NAT_REP = compose(
  NATIONAL_LEAD,
  grants(['person.read', 'person.restricted.read'], 'national'),
);

const NAT_SEC = compose(
  grants(READ_EVERYWHERE, 'national'),
  grants(PUBLISH, 'national'),
  grants(APPROVE_POSTS, 'national'),
  grants(CREATE_EVENTS, 'national'),
  grants(APPROVE_EVENTS, 'national'),
  grants(DOCUMENTS, 'national'),
  grants(ACCOUNTS, 'national'),
  grants(MASS_EMAIL, 'national'),
  grants(ROSTER, 'national'),
  grants(['integration.read', 'integration.manage'], 'national'),
  [grant('person.read', 'national')],
  grants(FILL_EVENT_DETAILS, 'national'),
  // An admin reads the dues oversight page and records nothing (M2f).
  [grant('payment.read.all', 'national')],
  grants(ADMIN_M2G, 'national'),
);

/** National Coordinator: national documents only — chapter minutes stay with the chapter. */
const NAT_COORD = compose(
  grants(READ_EVERYWHERE, 'national'),
  grants(PUBLISH, 'national'),
  grants(APPROVE_POSTS, 'national'),
  grants(CREATE_EVENTS, 'national'),
  grants(APPROVE_EVENTS, 'national'),
  grants(DOCUMENTS, 'national', { nationalOnly: true }),
  grants(ACCOUNTS, 'national'),
  grants(MASS_EMAIL, 'national'),
  [grant('helpdesk.answer', 'national')],
);

/** National Master Councillor: national posts only (no chapter posts, no approvals). */
const NAT_MC = compose(
  grants(READ_EVERYWHERE, 'national'),
  grants(PUBLISH, 'national', { nationalOnly: true }),
);

const NAT_TREAS = compose(grants(READ_EVERYWHERE, 'national'), grants(ALL_PAYMENTS, 'national'), [
  grant('payment.record', 'national'),
]);

/** System administrator — every permission at system scope (personal ones stay personal). */
const SELF_ONLY_PERMISSIONS: readonly Permission[] = [
  'event.rsvp',
  'notification.read',
  'helpdesk.create',
  'payment.pay',
];
/** Posting to the parents' feed belongs to the parent member type only (M2g.8), never to a role. */
const MEMBER_TYPE_ONLY_PERMISSIONS: readonly Permission[] = ['parents.post'];
const SYSADMIN: PermissionGrant[] = PERMISSIONS.filter(
  (permission) => !MEMBER_TYPE_ONLY_PERMISSIONS.includes(permission),
).map((permission) =>
  grant(permission, SELF_ONLY_PERMISSIONS.includes(permission) ? 'self' : 'system'),
);

// ---------------------------------------------------------------------------------------------
// Chapter roles
// ---------------------------------------------------------------------------------------------

/** Chapter Chairman — the single advisor point of contact: approves chapter output. */
const CH_CHAIRMAN = compose(
  grants(['chapter.directory.read', 'role.read'], 'chapter'),
  grants(PUBLISH, 'chapter'),
  grants(APPROVE_POSTS, 'chapter'),
  grants(CREATE_EVENTS, 'chapter'),
  grants(APPROVE_EVENTS, 'chapter'),
  grants(ADD_EVENT, 'chapter'),
  grants(FILL_EVENT_DETAILS, 'chapter'),
  grants(DOCUMENTS, 'chapter'),
  grants(ROSTER, 'chapter'),
  [grant('payment.read.chapter', 'chapter'), grant('person.chapter.read', 'chapter')],
  // Approves the chapter's member submissions to the library (M2g Decision 17).
  [grant('resource.approve', 'chapter')],
);

/** Chapter Master Councillor: publishes chapter posts and creates events; approvals stay with the Chairman. */
const CH_MC = compose(
  [grant('chapter.directory.read', 'chapter'), grant('person.chapter.read', 'chapter')],
  grants(PUBLISH, 'chapter'),
  grants(CREATE_EVENTS, 'chapter'),
  grants(ADD_EVENT, 'chapter'),
  grants(FILL_EVENT_DETAILS, 'chapter'),
);

/** Senior / Junior Councillor: submit posts for approval. */
const CH_COUNCILLOR = compose(
  [grant('chapter.directory.read', 'chapter')],
  grants(SUBMIT, 'chapter'),
  grants(ADD_EVENT, 'chapter'),
);

/** Chapter Secretary: submits posts, uploads minutes, manages the roster and keeps attendance. */
const CH_SEC = compose(
  [grant('chapter.directory.read', 'chapter'), grant('person.chapter.read', 'chapter')],
  grants(SUBMIT, 'chapter'),
  grants(DOCUMENTS, 'chapter'),
  grants(['member.access.manage', 'member.profile.read'], 'chapter'),
  grants(['event.participants.read', 'attendance.read', 'attendance.manage'], 'chapter'),
  grants(ADD_EVENT, 'chapter'),
  grants(FILL_EVENT_DETAILS, 'chapter'),
);

const CH_TREAS = compose(
  [grant('chapter.directory.read', 'chapter')],
  grants(['payment.read.chapter', 'payment.record'], 'chapter'),
  grants(ADD_EVENT, 'chapter'),
);

function definition(
  role: Role,
  level: RoleDefinition['level'],
  rank: number,
  allowedScopeLevels: ScopeLevel[],
  roleGrants: PermissionGrant[],
): RoleDefinition {
  return {
    role,
    level,
    rank,
    labelKey: labelKeys.role(role),
    descriptionKey: labelKeys.roleDescription(role),
    allowedScopeLevels,
    defaultScopeLevel: allowedScopeLevels[0] ?? 'chapter',
    grants: roleGrants,
  };
}

/** Data-driven role behaviour. The UI must never branch on role names — check permissions. */
export const ROLE_DEFINITIONS: Record<Role, RoleDefinition> = {
  sysadmin: definition('sysadmin', 'national', 10, ['system'], SYSADMIN),
  exec_director: definition('exec_director', 'national', 9, ['national'], EXEC_DIRECTOR),
  nat_rep: definition('nat_rep', 'national', 9, ['national'], NAT_REP),
  nat_sec: definition('nat_sec', 'national', 8, ['national'], NAT_SEC),
  nat_coord: definition('nat_coord', 'national', 7, ['national'], NAT_COORD),
  nat_mc: definition('nat_mc', 'national', 6, ['national'], NAT_MC),
  nat_treas: definition('nat_treas', 'national', 6, ['national'], NAT_TREAS),
  ch_chairman: definition('ch_chairman', 'chapter', 5, ['chapter'], CH_CHAIRMAN),
  ch_mc: definition('ch_mc', 'chapter', 4, ['chapter'], CH_MC),
  ch_sc: definition('ch_sc', 'chapter', 3, ['chapter'], CH_COUNCILLOR),
  ch_jc: definition('ch_jc', 'chapter', 3, ['chapter'], CH_COUNCILLOR),
  ch_sec: definition('ch_sec', 'chapter', 3, ['chapter'], CH_SEC),
  ch_treas: definition('ch_treas', 'chapter', 3, ['chapter'], CH_TREAS),
  /** General advisor, held nationally: reads like any advisor, publishes nothing. */
  advisor: definition('advisor', 'national', 1, ['national'], []),
};

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}

export function roleRank(role: Role): number {
  return ROLE_DEFINITIONS[role].rank;
}

/** Highest rank among roles (0 when none). */
export function maxRoleRank(roles: ReadonlyArray<{ role: Role }>): number {
  return roles.reduce((max, r) => Math.max(max, roleRank(r.role)), 0);
}

/** Roles ordered highest rank first (stable on the matrix order). */
export function sortRolesByRank<T extends { role: Role }>(roles: readonly T[]): T[] {
  return [...roles].sort(
    (a, b) => roleRank(b.role) - roleRank(a.role) || ROLES.indexOf(a.role) - ROLES.indexOf(b.role),
  );
}

/** Role definitions in matrix order (for tables and pickers). */
export function listRoleDefinitions(): RoleDefinition[] {
  return ROLES.map((r) => ROLE_DEFINITIONS[r]);
}
