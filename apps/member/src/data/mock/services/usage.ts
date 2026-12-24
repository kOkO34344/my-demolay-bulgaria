import type {
  ID,
  LocalizedText,
  UsageBreakdown,
  UsageBreakdownRow,
  UsageDimension,
  UsageOverview,
  UsageSession,
} from '@/domain';
import { sofiaWallTimeToIso, toSofiaDateKey } from '@/i18n/format';

import type { UsageEventRow, UsageSessionRow } from '../../store/schema';

/**
 * The mock's usage roll-up (M2g.4), computed on read from the raw rows: the same cells as SQL's
 * internal.usage_cells_for_day (sign-ins as kind `login`, events per feature, by Sofia day, chapter,
 * country, city, device class and the minor flag). No user id or IP leaves these functions except
 * through `sessionView` (per-person views only).
 */
export interface UsageCell {
  day: string;
  kind: 'login' | 'page' | 'feature';
  featureKey: string;
  chapterId: ID | null;
  countryCode: string | null;
  city: string | null;
  deviceClass: UsageSessionRow['deviceClass'];
  isMinor: boolean;
  events: number;
  users: number;
  sessions: number;
}

/** Inclusive Sofia-day bounds of a range as UTC instants: [start of `from`, start of the day after `to`). */
export function rangeBounds(from: string, to: string): { lo: number; hi: number } {
  const [y, m, d] = to.split('-').map(Number);
  const next = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, (d ?? 1) + 1)).toISOString().slice(0, 10);
  return { lo: Date.parse(sofiaWallTimeToIso(from, '00:00')), hi: Date.parse(sofiaWallTimeToIso(next, '00:00')) };
}

/** Every day from `from` to `to`, inclusive. */
export function daysOf(from: string, to: string): string[] {
  const out: string[] = [];
  const [y, m, d] = from.split('-').map(Number);
  const cursor = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1));
  while (cursor.toISOString().slice(0, 10) <= to) {
    out.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return out;
}

export function usageCells(
  sessions: readonly UsageSessionRow[],
  events: readonly UsageEventRow[],
  from: string,
  to: string,
  includeMinors: boolean,
): UsageCell[] {
  const { lo, hi } = rangeBounds(from, to);
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const cells = new Map<string, UsageCell & { userSet: Set<ID>; sessionSet: Set<ID> }>();
  const add = (
    day: string,
    kind: UsageCell['kind'],
    featureKey: string,
    session: UsageSessionRow,
    isMinor: boolean,
    userId: ID,
    sessionId: ID,
    chapterId: ID | null,
  ) => {
    if (!includeMinors && isMinor) return;
    const key = [day, kind, featureKey, chapterId, session.countryCode, session.city, session.deviceClass, isMinor].join('|');
    let cell = cells.get(key);
    if (!cell) {
      cell = {
        day,
        kind,
        featureKey,
        chapterId,
        countryCode: session.countryCode,
        city: session.city,
        deviceClass: session.deviceClass,
        isMinor,
        events: 0,
        users: 0,
        sessions: 0,
        userSet: new Set(),
        sessionSet: new Set(),
      };
      cells.set(key, cell);
    }
    cell.events += 1;
    cell.userSet.add(userId);
    cell.sessionSet.add(sessionId);
  };
  for (const s of sessions) {
    const t = Date.parse(s.startedAt);
    if (t < lo || t >= hi) continue;
    add(toSofiaDateKey(s.startedAt), 'login', 'login', s, s.isMinor, s.userId, s.id, s.chapterId);
  }
  for (const e of events) {
    const t = Date.parse(e.occurredAt);
    const s = byId.get(e.sessionId);
    if (!s || t < lo || t >= hi) continue;
    add(toSofiaDateKey(e.occurredAt), e.kind, e.featureKey, s, e.isMinor, e.userId, e.sessionId, e.chapterId);
  }
  return [...cells.values()].map(({ userSet, sessionSet, ...cell }) => ({
    ...cell,
    users: userSet.size,
    sessions: sessionSet.size,
  }));
}

const sum = (cells: readonly UsageCell[], field: 'events' | 'users' | 'sessions') =>
  cells.reduce((n, c) => n + c[field], 0);

function top<T extends { events?: number; logins?: number }>(
  rows: T[],
  field: 'events' | 'logins',
  tie: (row: T) => string,
): T[] {
  return rows
    .sort((a, b) => (b[field] ?? 0) - (a[field] ?? 0) || tie(a).localeCompare(tie(b)))
    .slice(0, 10);
}

export function buildOverview(
  sessions: readonly UsageSessionRow[],
  events: readonly UsageEventRow[],
  from: string,
  to: string,
  includeMinors: boolean,
  chapterName: (id: ID | null) => LocalizedText | null,
): Omit<UsageOverview, 'geo'> {
  const cells = usageCells(sessions, events, from, to, includeMinors);
  const logins = cells.filter((c) => c.kind === 'login');
  const used = cells.filter((c) => c.kind !== 'login');
  const { lo, hi } = rangeBounds(from, to);
  const people = new Set(
    sessions
      .filter((s) => {
        const t = Date.parse(s.startedAt);
        return t >= lo && t < hi && (includeMinors || !s.isMinor);
      })
      .map((s) => s.userId),
  );
  const group = <K extends string>(rows: UsageCell[], keyOf: (c: UsageCell) => K) => {
    const out = new Map<K, UsageCell[]>();
    for (const c of rows) out.set(keyOf(c), [...(out.get(keyOf(c)) ?? []), c]);
    return out;
  };
  return {
    from,
    to,
    includeMinors,
    totals: { logins: sum(logins, 'events'), events: sum(used, 'events'), users: people.size },
    series: daysOf(from, to).map((day) => {
      const ofDay = logins.filter((c) => c.day === day);
      return { day, users: sum(ofDay, 'users'), logins: sum(ofDay, 'events') };
    }),
    topFeatures: top(
      [...group(used, (c) => c.featureKey)].map(([key, cs]) => ({
        key,
        events: sum(cs, 'events'),
        users: sum(cs, 'users'),
      })),
      'events',
      (r) => r.key,
    ),
    topChapters: top(
      [...group(logins, (c) => c.chapterId ?? '')].map(([id, cs]) => ({
        chapterId: id || null,
        chapterName: chapterName(id || null),
        logins: sum(cs, 'events'),
        users: sum(cs, 'users'),
      })),
      'logins',
      (r) => r.chapterId ?? '',
    ),
    topCities: top(
      [...group(logins, (c) => `${c.countryCode ?? ''}|${c.city ?? ''}`)].map(([, cs]) => ({
        countryCode: cs[0]?.countryCode ?? null,
        city: cs[0]?.city ?? null,
        logins: sum(cs, 'events'),
        users: sum(cs, 'users'),
      })),
      'logins',
      (r) => `${r.countryCode ?? ''}|${r.city ?? ''}`,
    ),
  };
}

export function buildBreakdown(
  sessions: readonly UsageSessionRow[],
  events: readonly UsageEventRow[],
  dimension: UsageDimension,
  from: string,
  to: string,
  feature: string | null,
  includeMinors: boolean,
  chapterName: (id: ID | null) => LocalizedText | null,
): UsageBreakdown {
  const cells = usageCells(sessions, events, from, to, includeMinors).filter((c) =>
    dimension === 'feature'
      ? c.kind !== 'login' && (feature === null || c.featureKey === feature)
      : feature === null
        ? c.kind === 'login'
        : c.kind !== 'login' && c.featureKey === feature,
  );
  const keyOf = (c: UsageCell): string | null => {
    switch (dimension) {
      case 'feature':
        return c.featureKey;
      case 'chapter':
        return c.chapterId;
      case 'country':
        return c.countryCode;
      case 'device':
        return c.deviceClass;
      default:
        return `${c.countryCode ?? ''}|${c.city ?? ''}`;
    }
  };
  const groups = new Map<string | null, UsageCell[]>();
  for (const c of cells) groups.set(keyOf(c), [...(groups.get(keyOf(c)) ?? []), c]);
  const rows: UsageBreakdownRow[] = [...groups].map(([key, cs]) => {
    const first = cs[0] as UsageCell;
    const chapterId = dimension === 'chapter' ? first.chapterId : null;
    return {
      key,
      featureKey: dimension === 'feature' ? first.featureKey : null,
      chapterId,
      chapterName: dimension === 'chapter' ? chapterName(chapterId) : null,
      countryCode: dimension === 'city' || dimension === 'country' ? first.countryCode : null,
      city: dimension === 'city' ? first.city : null,
      deviceClass: dimension === 'device' ? first.deviceClass : null,
      events: sum(cs, 'events'),
      users: sum(cs, 'users'),
      sessions: sum(cs, 'sessions'),
    };
  });
  rows.sort((a, b) => b.events - a.events || (a.key ?? '').localeCompare(b.key ?? ''));
  return { dimension, from, to, feature, rows };
}

/** The per-person view of one session (the full address, as SQL's internal.usage_session_json). */
export function sessionView(s: UsageSessionRow): UsageSession {
  return {
    startedAt: s.startedAt,
    lastSeenAt: s.lastSeenAt,
    ip: s.ip,
    countryCode: s.countryCode,
    region: s.region,
    city: s.city,
    lat: s.lat,
    lon: s.lon,
    uaFamily: s.uaFamily,
    deviceClass: s.deviceClass,
    isMinor: s.isMinor,
    chapterId: s.chapterId,
  };
}
