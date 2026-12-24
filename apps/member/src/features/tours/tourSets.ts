import type { Permission, Role, TourKey } from '@/domain';
import { paths, type RouteId } from '@/lib/routes';

/**
 * Role tips after the first sign-in (M2g.10): the card sets and the rules that choose the cards one
 * person sees. Every card is a title, two lines (`tours.cards.<id>.title|line1|line2`) and, mostly, a
 * link to the screen. A card is only offered when the person can open its screen today, so the sets
 * describe what each role can really do in the app now.
 *
 * Differences from the spec table of M2g.10 (each recorded in DECISIONS by the milestone):
 *  - The M2e (minutes) and M2f (dues) routes do not exist yet: the Treasurer gets one "coming" card,
 *    `active_dues` has no cards, and no card is written for minutes.
 *  - Members are pointed at `chapter` (the directory), not at Member Management.
 *  - The cap is 7 cards for someone with no office and 14 for an office holder, and an office
 *    holder's own member set is cut to two cards, so the office cards are not crowded out.
 */

/** What the card logic needs to know about the person: the policy of the signed-in subject. */
export interface TourAccess {
  can: (permission: Permission) => boolean;
  canAccessRoute: (route: RouteId) => boolean;
}

export interface TourCard {
  /** Key of `tours.cards.<id>`. */
  id: string;
  /** The screen the card opens; absent for a card that only informs. */
  route?: RouteId;
  to?: () => string;
  /** Shown only when the person holds this permission (on top of the route's own rule). */
  needs?: Permission;
  /** Not shown when the person holds this permission (a better card replaces it). */
  unless?: Permission;
}

const card = (c: TourCard): TourCard => c;

const NEWS = card({ id: 'news', route: 'news', to: () => paths.news() });
const EVENTS = card({
  id: 'events',
  route: 'events',
  to: () => paths.events(),
  unless: 'event.add',
});
const EVENTS_ADD = card({
  id: 'eventsAdd',
  route: 'eventAdd',
  to: () => paths.eventAdd(),
  needs: 'event.add',
});
const RESOURCES = card({ id: 'resources', route: 'resources', to: () => paths.resources() });
const CHAPTER = card({ id: 'chapter', route: 'chapter', to: () => paths.chapter() });
const SEARCH = card({ id: 'search', route: 'search', to: () => paths.search() });
const PROFILE = card({ id: 'profile', route: 'profile', to: () => paths.profile() });
const HELPDESK = card({ id: 'helpdesk', route: 'helpdesk', to: () => paths.helpdesk() });

const WORKSPACE = card({
  id: 'workspace',
  route: 'officerWorkspace',
  to: () => paths.officerWorkspace(),
});
const EVENT_CREATE = card({
  id: 'eventCreate',
  route: 'eventCreate',
  to: () => paths.eventCreate(),
  needs: 'event.create',
});
const EVENTS_FILL = card({
  id: 'eventsFill',
  route: 'eventsFill',
  to: () => paths.eventsFill(),
  needs: 'event.details.fill',
});
const POST_CREATE = card({
  id: 'postCreate',
  route: 'contentCreate',
  to: () => paths.contentCreate(),
  needs: 'post.publish',
});
const POST_APPROVALS = card({
  id: 'postApprovals',
  route: 'content',
  to: () => paths.content({ tab: 'review' }),
  needs: 'post.approve',
});
const EVENT_APPROVALS = card({
  id: 'eventApprovals',
  route: 'events',
  to: () => paths.events({ tab: 'drafts' }),
  needs: 'event.approve',
});
const ROSTER = card({
  id: 'roster',
  route: 'members',
  to: () => paths.members(),
  needs: 'member.access.manage',
});
const DOCUMENTS = card({
  id: 'documents',
  route: 'resources',
  to: () => paths.resources(),
  needs: 'resource.upload',
});
const ATTENDANCE = card({
  id: 'attendance',
  route: 'events',
  to: () => paths.events({ tab: 'past' }),
  needs: 'attendance.manage',
});
const PEOPLE = card({ id: 'people', route: 'adminPeople', to: () => paths.people() });

/** Dues arrive with M2f: until then one informing card, linked to the chapter page. */
const DUES_COMING = card({ id: 'duesComing', route: 'chapter', to: () => paths.chapter() });
const DUES_COMING_NATIONAL = card({
  id: 'duesComingNational',
  route: 'chapter',
  to: () => paths.chapter(),
});

export const TOUR_SET_CARDS: Record<TourKey, readonly TourCard[]> = {
  member: [NEWS, EVENTS, EVENTS_ADD, RESOURCES, CHAPTER, SEARCH, HELPDESK, PROFILE],
  // Reserved: the dues cards arrive with M2f under a new key, so nobody has them marked seen early.
  active_dues: [],
  parent: [
    card({ id: 'parentNews', route: 'news', to: () => paths.news() }),
    card({ id: 'parentEvents', route: 'events', to: () => paths.events() }),
    card({ id: 'parentResources', route: 'resources', to: () => paths.resources() }),
    card({ id: 'parentConsents', route: 'profile', to: () => paths.profile('consents') }),
    card({ id: 'parentHelp', route: 'helpdesk', to: () => paths.helpdesk() }),
  ],
  ch_mc: [WORKSPACE, EVENT_CREATE, EVENTS_FILL, POST_CREATE],
  ch_sec: [ROSTER, EVENTS_FILL, ATTENDANCE, DOCUMENTS],
  ch_treas: [DUES_COMING],
  ch_chairman: [POST_APPROVALS, EVENT_APPROVALS, WORKSPACE, ROSTER, EVENTS_FILL, DOCUMENTS],
  national: [
    card({ ...EVENT_CREATE, id: 'nationalEvents' }),
    card({ ...POST_CREATE, id: 'nationalPosts' }),
    POST_APPROVALS,
    EVENT_APPROVALS,
    card({
      id: 'accounts',
      route: 'verification',
      to: () => paths.verification(),
      needs: 'account.verify',
    }),
    PEOPLE,
    card({
      id: 'invitations',
      route: 'invitations',
      to: () => paths.invitations(),
    }),
  ],
  nat_treas: [DUES_COMING_NATIONAL],
  sysadmin: [
    card({ id: 'console', route: 'admin', to: () => paths.admin() }),
    card({ id: 'roles', route: 'adminRoles', to: () => paths.adminSection('roles') }),
    PEOPLE,
    card({ id: 'audit', route: 'adminAudit', to: () => paths.adminSection('audit') }),
    card({ ...DOCUMENTS, id: 'libraryUploads' }),
    card({ id: 'twoStep' }),
    card({ id: 'waves', route: 'adminWaves', to: () => paths.adminSection('waves') }),
    card({
      id: 'helpdeskQueue',
      route: 'helpdeskQueue',
      to: () => paths.helpdeskQueue(),
    }),
  ],
  install: [],
};

/** The order sets are shown in: the member-type set, then the office sets (as in the spec table). */
export const TOUR_SET_ORDER: readonly TourKey[] = [
  'member',
  'parent',
  'ch_mc',
  'ch_sec',
  'ch_treas',
  'ch_chairman',
  'national',
  'nat_treas',
  'sysadmin',
];

const ROLE_SET: Partial<Record<Role, TourKey>> = {
  ch_mc: 'ch_mc',
  ch_sec: 'ch_sec',
  ch_treas: 'ch_treas',
  ch_chairman: 'ch_chairman',
  exec_director: 'national',
  nat_rep: 'national',
  nat_sec: 'national',
  nat_coord: 'national',
  nat_mc: 'national',
  nat_treas: 'nat_treas',
  sysadmin: 'sysadmin',
};

/** Cards in the whole tour for someone without an office, and for an office holder. */
export const TOUR_CARD_CAP = 7;
export const TOUR_CARD_CAP_OFFICE = 14;
/** How much of the member set an office holder keeps (their office sets matter more). */
export const MEMBER_CARDS_WITH_OFFICE = 2;

/** The sets that apply to a person, in display order (the member-type set first). */
export function applicableSets(memberType: string, roles: readonly Role[]): TourKey[] {
  const keys = new Set<TourKey>([memberType === 'parent' ? 'parent' : 'member']);
  for (const role of roles) {
    const key = ROLE_SET[role];
    if (key) keys.add(key);
  }
  return TOUR_SET_ORDER.filter((key) => keys.has(key));
}

export interface TourSetView {
  key: TourKey;
  cards: TourCard[];
}

export interface TourPlan {
  /** The sets that show at least one card, in order. Marked seen when the tour is dismissed. */
  sets: TourSetView[];
  /** The cards in order, each with the set that owns it. */
  cards: Array<{ set: TourKey; card: TourCard }>;
}

function allowed(card: TourCard, access: TourAccess): boolean {
  if (card.route && !access.canAccessRoute(card.route)) return false;
  if (card.needs && !access.can(card.needs)) return false;
  if (card.unless && access.can(card.unless)) return false;
  return true;
}

/**
 * The cards one person sees, from the sets they have not seen yet.
 * 1. A card whose screen the person may not open, or whose permission they lack, is dropped.
 * 2. A member card that points where an office card points is dropped (the office card wins); an
 *    office card repeated in a later office set is shown once, in the first set.
 * 3. An office holder keeps two cards of the member set.
 * 4. Over the cap, the largest set loses its last card (a later set first on a tie); every set keeps
 *    its first card.
 */
export function planTour(
  memberType: string,
  roles: readonly Role[],
  seen: ReadonlySet<TourKey>,
  access: TourAccess,
): TourPlan {
  const unseen = applicableSets(memberType, roles).filter((key) => !seen.has(key));
  const memberKey = unseen.find((key) => key === 'member' || key === 'parent');
  const officeKeys = unseen.filter((key) => key !== memberKey);

  const views = new Map<TourKey, TourCard[]>();
  const officeIds = new Set<string>();
  const officeTargets = new Set<string>();
  for (const key of officeKeys) {
    const cards = TOUR_SET_CARDS[key].filter((c) => allowed(c, access) && !officeIds.has(c.id));
    for (const c of cards) {
      officeIds.add(c.id);
      if (c.to) officeTargets.add(c.to());
    }
    if (cards.length > 0) views.set(key, cards);
  }
  if (memberKey) {
    let cards = TOUR_SET_CARDS[memberKey].filter(
      (c) => allowed(c, access) && !(c.to && officeTargets.has(c.to())) && !officeIds.has(c.id),
    );
    if (views.size > 0) cards = cards.slice(0, MEMBER_CARDS_WITH_OFFICE);
    if (cards.length > 0) views.set(memberKey, cards);
  }

  const order = [...(memberKey ? [memberKey] : []), ...officeKeys].filter((key) => views.has(key));
  const cap = officeKeys.length > 0 ? TOUR_CARD_CAP_OFFICE : TOUR_CARD_CAP;
  const total = () => order.reduce((n, key) => n + (views.get(key)?.length ?? 0), 0);
  while (total() > cap) {
    let target: TourKey | null = null;
    for (const key of order) {
      const size = views.get(key)?.length ?? 0;
      if (size > 1 && (target === null || size >= (views.get(target)?.length ?? 0))) target = key;
    }
    if (target === null) break;
    views.get(target)?.pop();
  }

  const sets = order.map((key) => ({ key, cards: views.get(key) ?? [] }));
  return {
    sets,
    cards: sets.flatMap((s) => s.cards.map((c) => ({ set: s.key, card: c }))),
  };
}

/** The i18n key of a card's title (the dialog heading). */
export const cardTitleKey = (id: string): string => `tours.cards.${id}.title`;
