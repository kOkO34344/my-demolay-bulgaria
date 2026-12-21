import type { TFunction } from 'i18next';

import {
  ACCOUNT_STATUSES,
  AUDIT_ACTIONS,
  ENTITY_TYPES,
  PERMISSIONS,
  ROLES,
  SCOPE_LEVELS,
  type AuditLogEntryView,
  type AuditMetadataValue,
  type AuditQuery,
  type EntityType,
  type LocalizedMessage,
  type Role,
  type ScopeLevel,
} from '@/domain';
import { localizeText, labelKeys, sofiaWallTimeToIso, type Locale } from '@/i18n/public';
import { paths, type RouteId } from '@/lib/routes';

/** Page size of the audit table, passed explicitly. */
export const AUDIT_PAGE_SIZE = 25;

/**
 * An audit entry as the screen reads it. `action`, `entityType`, `actorRole` and `scope` are plain
 * strings, because rows written by a newer backend (and M3 system rows) carry codes that this
 * build does not know. Every label helper falls back to the raw code.
 */
export type AuditEntryLike = Omit<
  AuditLogEntryView,
  'action' | 'entityType' | 'actorRole' | 'scope'
> & {
  action: string;
  entityType: string;
  actorRole: string | null;
  scope: string;
};

// ---------------------------------------------------------------------------------------------
// URL state
// ---------------------------------------------------------------------------------------------

/** `?q=&action=&entityType=&chapter=&actor=&from=&to=&page=&entry=<auditEntryId>` */
export interface AuditUrlState {
  q: string;
  /** '' = all; a group prefix ending in "." (e.g. "post."); or one action code. */
  action: string;
  entityType: EntityType | 'all';
  /** 'all', 'national' (entries without a chapter) or a chapter id. */
  chapter: string;
  /** Actor user id, or null. */
  actor: string | null;
  /** Inclusive Sofia day, YYYY-MM-DD, or ''. */
  from: string;
  to: string;
  /** 1-based. */
  page: number;
  /** Open drawer, or null. */
  entry: string | null;
}

export const DEFAULT_AUDIT_URL_STATE: AuditUrlState = {
  q: '',
  action: '',
  entityType: 'all',
  chapter: 'all',
  actor: null,
  from: '',
  to: '',
  page: 1,
  entry: null,
};

/** The prefix groups ("post.", "event."…) derived from the action codes, in code order. */
export function actionGroups(): string[] {
  const seen = new Set<string>();
  for (const action of AUDIT_ACTIONS) seen.add(`${action.split('.')[0] ?? action}.`);
  return [...seen];
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function validDay(value: string | null): string {
  if (!value || !DAY.test(value)) return '';
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1));
  return date.toISOString().slice(0, 10) === value ? value : '';
}

export function parseAuditQuery(params: URLSearchParams): AuditUrlState {
  const rawAction = params.get('action')?.trim() ?? '';
  const known =
    actionGroups().includes(rawAction) || (AUDIT_ACTIONS as readonly string[]).includes(rawAction);
  const entityType = params.get('entityType') ?? '';
  const page = Number.parseInt(params.get('page') ?? '1', 10);
  const actor = params.get('actor')?.trim();
  const entry = params.get('entry')?.trim();
  return {
    q: (params.get('q') ?? '').trim(),
    action: known ? rawAction : '',
    entityType: (ENTITY_TYPES as readonly string[]).includes(entityType)
      ? (entityType as EntityType)
      : 'all',
    chapter: params.get('chapter')?.trim() || 'all',
    actor: actor ? actor : null,
    from: validDay(params.get('from')),
    to: validDay(params.get('to')),
    page: Number.isFinite(page) && page > 1 ? page : 1,
    entry: entry ? entry : null,
  };
}

/** Defaults are left out so that the URL stays short and linkable. */
export function serializeAuditQuery(state: AuditUrlState): URLSearchParams {
  const params = new URLSearchParams();
  if (state.q) params.set('q', state.q);
  if (state.action) params.set('action', state.action);
  if (state.entityType !== 'all') params.set('entityType', state.entityType);
  if (state.chapter !== 'all') params.set('chapter', state.chapter);
  if (state.actor) params.set('actor', state.actor);
  if (state.from) params.set('from', state.from);
  if (state.to) params.set('to', state.to);
  if (state.page > 1) params.set('page', String(state.page));
  if (state.entry) params.set('entry', state.entry);
  return params;
}

/** True when the filter has a start day after its end day (no query is sent then). */
export function isAuditRangeInvalid(state: Pick<AuditUrlState, 'from' | 'to'>): boolean {
  return state.from !== '' && state.to !== '' && state.from > state.to;
}

export function hasActiveAuditFilters(state: AuditUrlState): boolean {
  return (
    state.q !== '' ||
    state.action !== '' ||
    state.entityType !== 'all' ||
    state.chapter !== 'all' ||
    state.actor !== null ||
    state.from !== '' ||
    state.to !== ''
  );
}

/** Start of a Sofia day as a UTC instant. */
export function auditDayStart(day: string): string {
  return sofiaWallTimeToIso(day, '00:00');
}

/** Last millisecond of a Sofia day: the start of the next Sofia day minus 1 ms. */
export function auditDayEnd(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  const next = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, (d ?? 1) + 1)).toISOString().slice(0, 10);
  return new Date(Date.parse(sofiaWallTimeToIso(next, '00:00')) - 1).toISOString();
}

/**
 * The repository query for the URL state, or null when the date range is reversed. `page` is only
 * set when `withPage`, so the export asks for the whole filter.
 */
export function toAuditQuery(state: AuditUrlState, withPage = true): AuditQuery | null {
  if (isAuditRangeInvalid(state)) return null;
  const query: AuditQuery = {};
  if (state.q) query.search = state.q;
  if (state.action) query.action = state.action;
  if (state.entityType !== 'all') query.entityType = state.entityType;
  if (state.chapter === 'national') query.chapterId = null;
  else if (state.chapter !== 'all') query.chapterId = state.chapter;
  if (state.actor) query.actorId = state.actor;
  if (state.from) query.from = auditDayStart(state.from);
  if (state.to) query.to = auditDayEnd(state.to);
  if (withPage) {
    query.page = state.page;
    query.pageSize = AUDIT_PAGE_SIZE;
  }
  return query;
}

// ---------------------------------------------------------------------------------------------
// Labels (every helper falls back to the raw code)
// ---------------------------------------------------------------------------------------------

const MISSING = '\u0000missing\u0000';

/** The translation of `key`, or null when no such key exists (no console noise either). */
function translateIfPresent(t: TFunction, key: string, params?: Record<string, unknown>) {
  const text: unknown = t(key, { defaultValue: MISSING, ...params });
  return typeof text === 'string' && text !== MISSING ? text : null;
}

export function auditActionLabel(code: string, t: TFunction): string {
  return translateIfPresent(t, `auditActions.${code}`) ?? code;
}

export function auditEntityLabel(type: string, t: TFunction): string {
  return translateIfPresent(t, `entityTypes.${type}`) ?? type;
}

export function auditGroupLabel(prefix: string, t: TFunction): string {
  const name = prefix.endsWith('.') ? prefix.slice(0, -1) : prefix;
  return translateIfPresent(t, `adminAudit.groups.${name}`) ?? prefix;
}

const isRole = (value: string): value is Role => (ROLES as readonly string[]).includes(value);
const isScopeLevel = (value: string): value is ScopeLevel =>
  (SCOPE_LEVELS as readonly string[]).includes(value);

/** True for a role code that `RoleBadge` may be called with. */
export const isKnownRole = isRole;
/** True for a scope level that `ScopeBadge` may be called with. */
export const isKnownScopeLevel = isScopeLevel;

/** "System" for M3 system rows (`actorRole = 'system'`), the role title for a known role, else the raw code. */
export function auditActorRoleLabel(actorRole: string | null, t: TFunction): string | null {
  if (actorRole === null || actorRole === '') return null;
  if (actorRole === 'system') return t('adminAudit.system');
  return isRole(actorRole) ? t(labelKeys.role(actorRole)) : actorRole;
}

export function auditScopeLabel(scope: string, t: TFunction): string {
  if (isScopeLevel(scope)) return t(labelKeys.scopeLevel(scope));
  return scope === 'system' ? t('adminAudit.system') : scope;
}

/**
 * Display values of a summary's params. A `{en, bg}` object is localized; a code in a param named
 * `role`, `scope`, `permission` or `status` goes through its label key when it is a known code
 * (M3 writes codes, the mock writes localized objects: both read well).
 */
export function summaryParams(
  summary: LocalizedMessage,
  t: TFunction,
  lang: Locale,
): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  if (summary.kind !== 'key') return out;
  for (const [name, value] of Object.entries(summary.params ?? {})) {
    if (typeof value === 'object') {
      out[name] = localizeText(value, lang);
    } else if (typeof value === 'string') {
      out[name] = codeLabel(name, value, t) ?? value;
    } else {
      out[name] = value;
    }
  }
  return out;
}

function codeLabel(name: string, value: string, t: TFunction): string | null {
  switch (name) {
    case 'role':
      return isRole(value) ? t(labelKeys.role(value)) : null;
    case 'scope':
      return isScopeLevel(value) ? t(labelKeys.scopeLevel(value)) : null;
    case 'permission':
      return (PERMISSIONS as readonly string[]).includes(value)
        ? t(labelKeys.permission(value as (typeof PERMISSIONS)[number]))
        : null;
    case 'status':
      return (ACCOUNT_STATUSES as readonly string[]).includes(value)
        ? t(labelKeys.accountStatus(value as (typeof ACCOUNT_STATUSES)[number]))
        : null;
    default:
      return null;
  }
}

/** The one-line sentence of an entry in the active language. */
export function renderAuditSummary(summary: LocalizedMessage, t: TFunction, lang: Locale): string {
  if (summary.kind === 'text') return localizeText(summary.text, lang);
  return t(summary.key, summaryParams(summary, t, lang));
}

// ---------------------------------------------------------------------------------------------
// Metadata (allowlist) and links
// ---------------------------------------------------------------------------------------------

/** Metadata keys that may be shown. Every other key is hidden, in particular every id. */
export const AUDIT_METADATA_ALLOWLIST = [
  'role',
  'scopeLevel',
  'permission',
  'source',
  'positionCode',
  'active',
  'locale',
  'state',
  'entityType',
  'count',
  'rowCount',
  'filterKeys',
  'fields',
  'slug',
  'category',
  'present',
  'absent',
  'excused',
] as const;

export interface AuditMetadataRow {
  key: string;
  label: string;
  value: string;
}

function metadataValue(key: string, value: unknown, t: TFunction): string {
  if (typeof value === 'string') {
    if (key === 'role' && isRole(value)) return t(labelKeys.role(value));
    if (key === 'scopeLevel' && isScopeLevel(value)) return t(labelKeys.scopeLevel(value));
    if (key === 'entityType') return auditEntityLabel(value, t);
    if (key === 'permission' && (PERMISSIONS as readonly string[]).includes(value))
      return t(labelKeys.permission(value as (typeof PERMISSIONS)[number]));
    return value;
  }
  if (typeof value === 'boolean') return t(value ? 'adminAudit.yes' : 'adminAudit.no');
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return String(value);
  // Lists that SQL writes as JSON arrays (fields, filterKeys): one value after another.
  if (Array.isArray(value) && value.every((item) => item === null || typeof item !== 'object')) {
    return value.map((item) => metadataValue(key, item, t)).join(', ');
  }
  return JSON.stringify(value);
}

/** The metadata rows of the drawer: allowlisted keys only, in allowlist order. */
export function auditMetadataRows(
  entry: Pick<AuditEntryLike, 'metadata'>,
  t: TFunction,
): AuditMetadataRow[] {
  const metadata: Record<string, AuditMetadataValue> = entry.metadata ?? {};
  return AUDIT_METADATA_ALLOWLIST.filter((key) => Object.hasOwn(metadata, key)).map((key) => ({
    key,
    label: t(`adminAudit.metadata.${key}`),
    value: metadataValue(key, metadata[key], t),
  }));
}

/**
 * Where the entity of an entry can be opened, only when the viewer may open that route. The entry
 * carries no ticket text, so a ticket links to the queue by id.
 */
export function entityLink(
  entry: Pick<AuditEntryLike, 'entityType' | 'entityId'>,
  canAccess: (routeId: RouteId) => boolean,
): string | null {
  const id = entry.entityId;
  if (!id) return null;
  const when = (routeId: RouteId, link: string): string | null =>
    canAccess(routeId) ? link : null;
  switch (entry.entityType) {
    case 'announcement':
      return when('contentEdit', paths.contentEdit(id));
    case 'event':
      return when('eventDetail', paths.eventDetail(id));
    case 'member':
      return when('members', paths.members({ member: id }));
    case 'chapter':
      return when('chapter', `${paths.chapter()}?c=${encodeURIComponent(id)}`);
    case 'ticket':
      return when('helpdeskQueue', paths.helpdeskQueue({ ticket: id }));
    default:
      return null;
  }
}

/** Last 8 characters of an entity id, for the table. */
export function shortId(id: string): string {
  return id.length > 8 ? id.slice(-8) : id;
}

// ---------------------------------------------------------------------------------------------
// CSV export
// ---------------------------------------------------------------------------------------------

/** The fixed column set of the export, in this order. No metadata and no reasons. */
export const AUDIT_CSV_COLUMNS = [
  'id',
  'time',
  'actor',
  'actor_role',
  'action',
  'action_label',
  'entity_type',
  'entity_id',
  'chapter_id',
  'scope',
  'summary',
] as const;

/** Rows for `toCsv`: the header, then one row per entry. The summary is in the active language. */
export function buildAuditCsvRows(
  entries: readonly AuditEntryLike[],
  t: TFunction,
  lang: Locale,
): string[][] {
  return [
    [...AUDIT_CSV_COLUMNS],
    ...entries.map((entry) => [
      entry.id,
      entry.at,
      entry.actor ? localizeText(entry.actor.displayName, lang) : '',
      entry.actorRole ?? '',
      entry.action,
      auditActionLabel(entry.action, t),
      entry.entityType,
      entry.entityId,
      entry.chapterId ?? '',
      entry.scope,
      renderAuditSummary(entry.summary, t, lang),
    ]),
  ];
}

/** `audit-<YYYY-MM-DD>.csv` (the Sofia day of `now`). */
export function auditCsvFilename(day: string): string {
  return `audit-${day}.csv`;
}
