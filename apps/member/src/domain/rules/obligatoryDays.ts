import type { ID } from '../types/common';
import {
  OBLIGATORY_DAY_IDS,
  type EventCategory,
  type ObligatoryDayEvent,
  type ObligatoryDayId,
} from '../types/events';

/**
 * The seven obligatory days. There are no national dates: each chapter chooses its own and marks a
 * day by tagging one of its events. Pure helpers; `now` is always explicit.
 */

interface MonthDay {
  month: number;
  day: number;
}

export interface ObligatoryDay {
  id: ObligatoryDayId;
  order: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  suggestedCategory: EventCategory;
  /** The part of the year in which the day is observed, or null when the whole year counts. */
  season: { from: MonthDay; to: MonthDay } | null;
}

export const OBLIGATORY_DAYS: readonly ObligatoryDay[] = [
  { id: 'frank_land', order: 1, suggestedCategory: 'ceremony', season: null },
  {
    id: 'comfort',
    order: 2,
    suggestedCategory: 'service',
    season: { from: { month: 11, day: 15 }, to: { month: 12, day: 31 } },
  },
  { id: 'patriots', order: 3, suggestedCategory: 'education', season: null },
  { id: 'devotional', order: 4, suggestedCategory: 'ceremony', season: null },
  { id: 'educational', order: 5, suggestedCategory: 'education', season: null },
  { id: 'parents', order: 6, suggestedCategory: 'social', season: null },
  { id: 'government', order: 7, suggestedCategory: 'education', season: null },
];

export function isObligatoryDayId(value: string | null | undefined): value is ObligatoryDayId {
  return (OBLIGATORY_DAY_IDS as readonly string[]).includes(value ?? '');
}

const SOFIA_PARTS = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Sofia',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
});

function sofiaYmd(now: Date): { year: number; month: number; day: number } {
  const parts = SOFIA_PARTS.formatToParts(now);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value ?? 0);
  return { year: get('year'), month: get('month'), day: get('day') };
}

/** The calendar year in Europe/Sofia. */
export function sofiaYear(now: Date): number {
  return sofiaYmd(now).year;
}

/** Whether `now` (Sofia calendar date) falls in the day's season, both ends included. */
export function isInSeason(day: ObligatoryDay, now: Date): boolean {
  if (!day.season) return false;
  const { month, day: dom } = sofiaYmd(now);
  const value = month * 100 + dom;
  return (
    value >= day.season.from.month * 100 + day.season.from.day &&
    value <= day.season.to.month * 100 + day.season.to.day
  );
}

export type DayProgressState = 'held' | 'planned' | 'none';

export interface DayProgress {
  day: ObligatoryDayId;
  state: DayProgressState;
  event: ObligatoryDayEvent | null;
}

/**
 * Progress of one chapter (or, for `chapterId === null`, of the national events) on each of the
 * seven days: the latest event that has ended is "held", otherwise the earliest that has not ended
 * is "planned".
 */
export function dayProgress(
  events: readonly ObligatoryDayEvent[],
  chapterId: ID | null,
  now: Date,
): DayProgress[] {
  const own = events.filter((e) =>
    chapterId === null
      ? e.scope === 'national'
      : e.scope === 'chapter' && e.chapterId === chapterId,
  );
  const time = now.getTime();
  return OBLIGATORY_DAYS.map((def) => {
    const ofDay = own.filter((e) => e.day === def.id);
    const ended = ofDay.filter((e) => Date.parse(e.endsAt) < time);
    const upcoming = ofDay.filter((e) => Date.parse(e.endsAt) >= time);
    const held = ended.reduce<ObligatoryDayEvent | null>(
      (best, e) => (!best || Date.parse(e.endsAt) > Date.parse(best.endsAt) ? e : best),
      null,
    );
    if (held) return { day: def.id, state: 'held', event: held };
    const planned = upcoming.reduce<ObligatoryDayEvent | null>(
      (best, e) => (!best || Date.parse(e.startsAt) < Date.parse(best.startsAt) ? e : best),
      null,
    );
    return planned
      ? { day: def.id, state: 'planned', event: planned }
      : { day: def.id, state: 'none', event: null };
  });
}

export interface OverviewRow {
  /** The chapter id, or null for the national row. */
  chapterId: ID | null;
  cells: DayProgress[];
}

/** One row per active chapter (in the given order) and a last row for national events. */
export function overviewRows(
  events: readonly ObligatoryDayEvent[],
  chapters: ReadonlyArray<{ id: ID; status: string }>,
  now: Date,
): OverviewRow[] {
  return [
    ...chapters
      .filter((c) => c.status === 'active')
      .map((c) => ({ chapterId: c.id, cells: dayProgress(events, c.id, now) })),
    { chapterId: null, cells: dayProgress(events, null, now) },
  ];
}
