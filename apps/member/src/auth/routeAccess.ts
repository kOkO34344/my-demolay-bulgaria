import type { Permission, PolicyTarget, Subject } from '@/domain';
import { ROUTE_PATTERNS, type AdminSection, type RouteId } from '@/lib/routes';

import { can, isRestrictedSession } from './policy';

/**
 * Permission-based route & navigation access table. Route guards and every navigation surface
 * (sidebar, bottom nav, More menu, admin tabs) MUST use canAccessRoute / visibleNavItems —
 * never role names.
 */

export interface RouteAccessRule {
  /** No session required (login, password recovery). */
  public?: boolean;
  /** Subject must hold ALL of these (at any scope). */
  allOf?: Permission[];
  /** Subject must hold AT LEAST ONE of these (at any scope). */
  anyOf?: Permission[];
  /**
   * The permissions of allOf / anyOf must be held at NATIONAL scope, checked with
   * can(subject, p, { chapterId: null, level: 'national' }): national and system grants,
   * nationalOnly grants and national special assignments count; chapter grants do not.
   */
  atNational?: true;
  /**
   * The subject may open at least one of these routes by their own rules. A route named here
   * must not itself use anyRoute (asserted in a test).
   */
  anyRoute?: readonly RouteId[];
}

const NATIONAL_TARGET: PolicyTarget = { chapterId: null, level: 'national' };

const AUTHENTICATED: RouteAccessRule = {};

export const ROUTE_ACCESS: Record<RouteId, RouteAccessRule> = {
  login: { public: true },
  forgotPassword: { public: true },
  signup: { public: true },
  invite: { public: true },
  legalIndex: { public: true },
  legalDocument: { public: true },
  home: AUTHENTICATED,
  news: { allOf: ['feed.read'] },
  newsDetail: { allOf: ['feed.read'] },
  events: { allOf: ['event.read'] },
  eventCreate: { allOf: ['event.create'] },
  eventAdd: { allOf: ['event.add'] },
  eventsFill: { allOf: ['event.details.fill'] },
  eventDetail: { allOf: ['event.read'] },
  /** The creator of a member-added event edits it too (the page checks the event itself). */
  eventEdit: { anyOf: ['event.update', 'event.add'] },
  eventAttendance: { anyOf: ['attendance.read', 'attendance.manage'] },
  chapter: { allOf: ['chapter.read'] },
  /** Open to every signed-in person; the page asks the database whether the beta switch is on. */
  chapterQuestionnaire: AUTHENTICATED,
  resources: { allOf: ['resource.read'] },
  notifications: { allOf: ['notification.read'] },
  profile: AUTHENTICATED,
  onboarding: AUTHENTICATED,
  acceptTerms: AUTHENTICATED,
  welcome: AUTHENTICATED,
  more: AUTHENTICATED,
  helpdesk: { allOf: ['helpdesk.create'] },
  helpdeskQueue: { allOf: ['helpdesk.answer'] },
  /**
   * Any signed-in member except parents (M2g.6). `event.rsvp` is held at self scope by every
   * member type but `parent` (and by the system administrator), so it needs no home chapter;
   * `chapter.read` covers a role holder who reads a chapter. `resource.read` would let parents in.
   */
  abroad: { anyOf: ['event.rsvp', 'chapter.read'] },
  search: AUTHENTICATED,
  // 'translation.create' stands for "holds an office that writes posts" (policy.ts OFFICE_PERMISSION):
  // every member type holds post.create since M2i.6, but the workspace is for officers.
  officerWorkspace: {
    anyOf: ['translation.create', 'event.create', 'attendance.manage', 'resource.upload'],
  },
  /** Everyone who writes posts finds their drafts here; approvers also get the review queue. */
  content: { anyOf: ['post.create', 'post.approve', 'post.publish'] },
  contentCreate: { allOf: ['post.create'] },
  contentEdit: { anyOf: ['post.update', 'post.approve', 'post.publish'] },
  members: { allOf: ['member.access.manage'] },
  verification: { allOf: ['account.verify'] },
  invitations: { anyOf: ['member.access.manage', 'account.verify'] },
  /** Opens when at least one Administration tab opens (kept equal to ADMIN_TABS by a test). */
  admin: {
    anyRoute: [
      'adminMembers',
      'adminChapters',
      'adminContent',
      'adminEvents',
      'adminRoles',
      'adminPermissions',
      'adminMappings',
      'adminTranslations',
      'adminAudit',
      'adminSync',
      'adminPeople',
      'adminWaves',
      'adminChapterQuestionnaire',
      'adminReports',
    ],
  },
  adminMembers: { allOf: ['system.manage', 'member.access.manage'] },
  adminChapters: { allOf: ['system.manage', 'chapter.update'] },
  adminContent: { allOf: ['system.manage', 'post.publish'] },
  adminEvents: { allOf: ['system.manage', 'event.update'] },
  adminRoles: { allOf: ['role.read'] },
  adminPermissions: { allOf: ['system.manage', 'role.read'] },
  adminMappings: { allOf: ['system.manage', 'role.mapping.manage'] },
  adminTranslations: { anyOf: ['translation.create', 'translation.review'], atNational: true },
  adminAudit: { allOf: ['system.manage', 'audit.read.national'] },
  adminSync: { allOf: ['integration.read'] },
  adminPeople: { allOf: ['person.read'] },
  adminWaves: { allOf: ['wave.manage'] },
  dues: { allOf: ['payment.pay'] },
  duesOld: { allOf: ['payment.pay'] },
  /** Opens with the national or the chapter reading right, at any scope. */
  treasury: { anyOf: ['payment.read.all', 'payment.read.chapter'] },
  /** The repository decides which receipts the person may open. */
  duesReceipt: { anyOf: ['payment.pay', 'payment.read.all', 'payment.read.chapter'] },
  adminChapterQuestionnaire: { allOf: ['system.manage'] },
  /** Messages (M2h): members, seniors, advisors and parents (`chat.use`, self scope). */
  messages: { allOf: ['chat.use'] },
  /** The reports queue: only the reviewers of reports (the system administrators). */
  adminReports: { allOf: ['chat.report.review'] },
  /** The application form is public and also opens for a signed-in person (M2h). */
  apply: { public: true },
  /** The Chairman reviews; holders of `person.restricted.read` read every chapter's, read-only. */
  applications: { anyOf: ['application.review', 'person.restricted.read'] },
  applicationDetail: { anyOf: ['application.review', 'person.restricted.read'] },
};

/** The only signed-in route a restricted session (a pending parent) may open. */
export const RESTRICTED_ROUTES: readonly RouteId[] = ['welcome'];

/** Route-level check (object-level checks still happen inside pages via policy helpers). */
export function canAccessRoute(
  subject: Subject | null | undefined,
  routeId: RouteId,
  now?: Date,
): boolean {
  const rule = ROUTE_ACCESS[routeId];
  if (rule.public) return true;
  if (!subject) return false;
  if (isRestrictedSession(subject)) return RESTRICTED_ROUTES.includes(routeId);
  const target = rule.atNational ? NATIONAL_TARGET : undefined;
  if (rule.allOf && !rule.allOf.every((p) => can(subject, p, target, now))) return false;
  if (rule.anyOf && !rule.anyOf.some((p) => can(subject, p, target, now))) return false;
  if (rule.anyRoute && !rule.anyRoute.some((id) => canAccessRoute(subject, id, now))) return false;
  return true;
}

export type NavGroup = 'main' | 'workspace' | 'account';
export type NavPlacement = 'sidebar' | 'mobileBottom' | 'mobileMore';

export interface NavItem {
  id: RouteId;
  path: string;
  /** i18n key */
  labelKey: string;
  /** Shorter label for the mobile bottom bar. */
  shortLabelKey?: string;
  group: NavGroup;
  placements: NavPlacement[];
  /**
   * The sidebar link shows only to holders of one of these (the route itself stays open to every
   * author). Content Management is for officers; members, advisors, seniors and parents write
   * posts from the News page (M2i.6).
   */
  navAnyOf?: Permission[];
}

/** Ordered navigation model (icons are chosen by the shell per `id`). */
export const NAV_ITEMS: NavItem[] = [
  {
    id: 'home',
    path: ROUTE_PATTERNS.home,
    labelKey: 'nav.home',
    group: 'main',
    placements: ['sidebar', 'mobileBottom'],
  },
  {
    id: 'news',
    path: ROUTE_PATTERNS.news,
    labelKey: 'nav.news',
    group: 'main',
    placements: ['sidebar', 'mobileBottom'],
  },
  {
    id: 'events',
    path: ROUTE_PATTERNS.events,
    labelKey: 'nav.events',
    group: 'main',
    placements: ['sidebar', 'mobileBottom'],
  },
  {
    id: 'chapter',
    path: ROUTE_PATTERNS.chapter,
    labelKey: 'nav.chapter',
    shortLabelKey: 'nav.chapterShort',
    group: 'main',
    placements: ['sidebar', 'mobileBottom'],
  },
  {
    id: 'resources',
    path: ROUTE_PATTERNS.resources,
    labelKey: 'nav.resources',
    group: 'main',
    placements: ['sidebar', 'mobileMore'],
  },
  {
    id: 'notifications',
    path: ROUTE_PATTERNS.notifications,
    labelKey: 'nav.notifications',
    group: 'main',
    placements: ['sidebar', 'mobileMore'],
  },
  {
    id: 'messages',
    path: ROUTE_PATTERNS.messages,
    labelKey: 'nav.messages',
    group: 'main',
    placements: ['sidebar', 'mobileMore'],
  },
  {
    id: 'officerWorkspace',
    path: ROUTE_PATTERNS.officerWorkspace,
    labelKey: 'nav.officerWorkspace',
    group: 'workspace',
    placements: ['sidebar', 'mobileMore'],
  },
  {
    id: 'content',
    path: ROUTE_PATTERNS.content,
    labelKey: 'nav.contentManagement',
    group: 'workspace',
    placements: ['sidebar', 'mobileMore'],
    navAnyOf: ['translation.create', 'post.approve', 'post.publish'],
  },
  {
    id: 'members',
    path: ROUTE_PATTERNS.members,
    labelKey: 'nav.memberManagement',
    group: 'workspace',
    placements: ['sidebar', 'mobileMore'],
  },
  {
    id: 'applications',
    path: ROUTE_PATTERNS.applications,
    labelKey: 'nav.applications',
    group: 'workspace',
    placements: ['sidebar', 'mobileMore'],
  },
  {
    id: 'invitations',
    path: ROUTE_PATTERNS.invitations,
    labelKey: 'nav.invitations',
    group: 'workspace',
    placements: ['sidebar', 'mobileMore'],
  },
  {
    id: 'verification',
    path: ROUTE_PATTERNS.verification,
    labelKey: 'nav.verification',
    group: 'workspace',
    placements: ['sidebar', 'mobileMore'],
  },
  {
    id: 'helpdeskQueue',
    path: ROUTE_PATTERNS.helpdeskQueue,
    labelKey: 'nav.helpdeskQueue',
    group: 'workspace',
    placements: ['sidebar', 'mobileMore'],
  },
  {
    id: 'admin',
    path: ROUTE_PATTERNS.admin,
    labelKey: 'nav.administration',
    group: 'workspace',
    placements: ['sidebar', 'mobileMore'],
  },
  {
    id: 'treasury',
    path: ROUTE_PATTERNS.treasury,
    labelKey: 'nav.treasury',
    group: 'workspace',
    placements: ['sidebar', 'mobileMore'],
  },
  {
    id: 'dues',
    path: ROUTE_PATTERNS.dues,
    labelKey: 'nav.dues',
    group: 'account',
    placements: ['sidebar', 'mobileMore'],
  },
  {
    id: 'abroad',
    path: ROUTE_PATTERNS.abroad,
    labelKey: 'nav.abroad',
    group: 'account',
    placements: ['sidebar', 'mobileMore'],
  },
  {
    id: 'helpdesk',
    path: ROUTE_PATTERNS.helpdesk,
    labelKey: 'nav.helpdesk',
    group: 'account',
    placements: ['sidebar', 'mobileMore'],
  },
  {
    id: 'profile',
    path: ROUTE_PATTERNS.profile,
    labelKey: 'nav.profile',
    group: 'account',
    placements: ['sidebar', 'mobileMore'],
  },
  {
    id: 'more',
    path: ROUTE_PATTERNS.more,
    labelKey: 'nav.more',
    group: 'account',
    placements: ['mobileBottom'],
  },
];

/** Navigation items the subject may see, optionally for one placement, in display order. */
export function visibleNavItems(
  subject: Subject | null | undefined,
  placement?: NavPlacement,
  now?: Date,
): NavItem[] {
  return NAV_ITEMS.filter(
    (item) =>
      (!placement || item.placements.includes(placement)) &&
      canAccessRoute(subject, item.id, now) &&
      (!item.navAnyOf ||
        item.navAnyOf.some((permission) => can(subject, permission, undefined, now))),
  );
}

export interface AdminTab {
  section: AdminSection;
  routeId: RouteId;
  labelKey: string;
}

export const ADMIN_TABS: AdminTab[] = [
  { section: 'members', routeId: 'adminMembers', labelKey: 'nav.admin.members' },
  { section: 'chapters', routeId: 'adminChapters', labelKey: 'nav.admin.chapters' },
  { section: 'content', routeId: 'adminContent', labelKey: 'nav.admin.content' },
  { section: 'events', routeId: 'adminEvents', labelKey: 'nav.admin.events' },
  { section: 'roles', routeId: 'adminRoles', labelKey: 'nav.admin.roles' },
  { section: 'permissions', routeId: 'adminPermissions', labelKey: 'nav.admin.permissions' },
  { section: 'mappings', routeId: 'adminMappings', labelKey: 'nav.admin.mappings' },
  { section: 'translations', routeId: 'adminTranslations', labelKey: 'nav.admin.translations' },
  { section: 'audit', routeId: 'adminAudit', labelKey: 'nav.admin.audit' },
  { section: 'sync', routeId: 'adminSync', labelKey: 'nav.admin.sync' },
  { section: 'people', routeId: 'adminPeople', labelKey: 'nav.admin.people' },
  { section: 'waves', routeId: 'adminWaves', labelKey: 'nav.admin.waves' },
  {
    section: 'chapter-questionnaire',
    routeId: 'adminChapterQuestionnaire',
    labelKey: 'nav.admin.chapterQuestionnaire',
  },
  { section: 'reports', routeId: 'adminReports', labelKey: 'nav.admin.reports' },
];

export function visibleAdminTabs(subject: Subject | null | undefined, now?: Date): AdminTab[] {
  return ADMIN_TABS.filter((tab) => canAccessRoute(subject, tab.routeId, now));
}
