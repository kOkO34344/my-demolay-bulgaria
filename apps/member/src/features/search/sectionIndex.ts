import type { Subject } from '@/domain';
import { ADMIN_TABS, NAV_ITEMS, canAccessRoute, type NavItem } from '@/auth';
import { ROUTE_PATTERNS, type RouteId } from '@/lib/routes';

import { matchesWordStart, type SuggestionCandidate } from './textMatch';

/**
 * Words people use for a section besides its name, in both languages (matched in either script, so
 * they are written once). These are search keywords, never shown. The label shown is always the
 * navigation label in the reader's language.
 */
const SYNONYMS: Partial<Record<RouteId, string>> = {
  home: 'dashboard начало начална страница табло home start',
  news: 'новини публикации съобщения обяви анонси feed posts announcements articles',
  events:
    'събития събитие календар програма срещи среща мероприятия calendar schedule meetings rsvp attendance',
  eventCreate: 'ново събитие създай събитие add event create event new event',
  chapter:
    'обител обители моята обител указател членове братя chapter chapters directory members my chapter',
  resources:
    'ресурси библиотека документи файлове материали ритуали ритуал library documents files downloads ritual rituals',
  notifications: 'известия нотификации уведомления alerts notifications bell inbox',
  profile: 'профил акаунт настройки моят профил account settings my profile password парола',
  helpdesk: 'помощ поддръжка въпроси проблем заявка help support contact ticket question',
  abroad:
    'дьо моле по света чужбина в чужбина юрисдикции европа регион карта координатор abroad world international jurisdictions europe region map coordinator',
  parents:
    'родители родител идеи молби предложения библиотека за родители parents parent ideas requests proposals feed',
  helpdeskQueue: 'заявки за помощ опашка helpdesk queue tickets support queue',
  officerWorkspace: 'работно място длъжностно лице офицери задачи workspace officer tasks to do',
  content:
    'управление на съдържанието съдържание публикации чернови редактор content editor drafts',
  contentCreate: 'нова публикация напиши новина create post new post write news',
  members: 'управление на членове списък членове регистър roster members register people',
  invitations: 'покани покана invite invitations invite members',
  verification: 'потвърждение верификация проверка на профили verification verify accounts',
  admin: 'администрация управление настройки administration admin settings',
  adminMembers: 'членове акаунти потребители members accounts users',
  adminChapters: 'обители обител chapters chapter',
  adminContent: 'съдържание публикации content posts',
  adminEvents: 'събития events',
  adminRoles: 'роли права roles',
  adminPermissions: 'разрешения права permissions',
  adminMappings: 'позиции съответствие длъжности position mapping positions',
  adminTranslations: 'преводи език translations language',
  adminAudit: 'журнал одит история действия audit log history',
  adminSync: 'импорт регистър синхронизация registry import sync escribe',
  adminPeople: 'хора лица people persons',
  adminWaves: 'вълни покани вълна waves onboarding',
  adminUsage:
    'използване статистика влизания анализи градове ip usage analytics statistics sign-ins logins cities',
  adminChapterQuestionnaire: 'въпросник обител отговори въпроси questionnaire chapter answers beta',
};

/** One searchable section the reader may open. */
export interface SectionEntry {
  id: RouteId;
  path: string;
  /** i18n key of the shown name. */
  labelKey: string;
  /** i18n key of the parent label (admin tabs sit under Administration). */
  parentKey?: string;
  keywords: string;
}

const EXTRA: Array<{ id: RouteId; labelKey: string }> = [
  { id: 'eventCreate', labelKey: 'shell.routes.eventCreate' },
  { id: 'contentCreate', labelKey: 'shell.routes.contentCreate' },
];

function allEntries(): SectionEntry[] {
  const fromNav = NAV_ITEMS.filter((item: NavItem) => item.id !== 'more').map((item) => ({
    id: item.id,
    path: item.path,
    labelKey: item.labelKey,
    keywords: SYNONYMS[item.id] ?? '',
  }));
  const fromAdmin = ADMIN_TABS.map((tab) => ({
    id: tab.routeId,
    path: ROUTE_PATTERNS[tab.routeId],
    labelKey: tab.labelKey,
    parentKey: 'nav.administration',
    keywords: SYNONYMS[tab.routeId] ?? '',
  }));
  const extra = EXTRA.map((item) => ({
    id: item.id,
    path: ROUTE_PATTERNS[item.id],
    labelKey: item.labelKey,
    keywords: SYNONYMS[item.id] ?? '',
  }));
  return [...fromNav, ...extra, ...fromAdmin];
}

/** The sections the subject may open (the same route rules as the navigation). */
export function visibleSections(subject: Subject | null | undefined): SectionEntry[] {
  return allEntries().filter((entry) => canAccessRoute(subject, entry.id));
}

/** Translates a key in one fixed language (matching is done in both languages at once). */
export type FixedT = (key: string) => string;

function namesOf(entry: SectionEntry, en: FixedT, bg: FixedT): string[] {
  return [
    en(entry.labelKey),
    bg(entry.labelKey),
    ...(entry.parentKey ? [en(entry.parentKey), bg(entry.parentKey)] : []),
  ];
}

/**
 * Sections whose name or a synonym matches the query, best first: a name match before a synonym
 * match, a shorter name before a longer one. Administration tabs follow the other sections.
 */
export function findSections(
  query: string,
  sections: readonly SectionEntry[],
  en: FixedT,
  bg: FixedT,
): SectionEntry[] {
  const scored: Array<{ entry: SectionEntry; score: number }> = [];
  sections.forEach((entry, index) => {
    const names = namesOf(entry, en, bg);
    const ownNames = names.slice(0, 2);
    const nameHit = ownNames.some((name) => matchesWordStart(query, name));
    const keywordHit = matchesWordStart(query, entry.keywords);
    const parentHit = !nameHit && !keywordHit && matchesWordStart(query, names.join(' '));
    if (!nameHit && !keywordHit && !parentHit) return;
    const score =
      (nameHit ? 0 : keywordHit ? 100 : 200) +
      (entry.parentKey ? 120 : 0) +
      (ownNames[0]?.length ?? 0) +
      index / 1000;
    scored.push({ entry, score });
  });
  return scored.sort((a, b) => a.score - b.score).map((row) => row.entry);
}

/** Suggestion candidates: every visible section's names and single keywords. */
export function sectionCandidates(
  sections: readonly SectionEntry[],
  shown: FixedT,
  en: FixedT,
  bg: FixedT,
): Array<SuggestionCandidate<SectionEntry>> {
  return sections.map((entry) => ({
    label: shown(entry.labelKey),
    alternates: [
      en(entry.labelKey),
      bg(entry.labelKey),
      ...entry.keywords.split(' ').filter((w) => w.length > 3),
    ],
    value: entry,
  }));
}
