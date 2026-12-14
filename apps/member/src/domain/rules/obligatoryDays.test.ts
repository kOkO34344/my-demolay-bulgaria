import { afterEach, describe, expect, it } from 'vitest';

import type { ObligatoryDayEvent, ObligatoryDayId } from '@/domain';
import { OBLIGATORY_DAY_IDS } from '@/domain';
import { labelKeys } from '@/i18n/labels';
import { buildResources } from '@/i18n/resources';
import { resetClock, setClock } from '@/lib/clock';

import {
  OBLIGATORY_DAYS,
  dayProgress,
  isInSeason,
  isObligatoryDayId,
  overviewRows,
  sofiaYear,
} from './obligatoryDays';

afterEach(() => resetClock());

const NOW = new Date('2026-07-01T09:00:00Z');

function ev(
  id: string,
  day: ObligatoryDayId,
  chapterId: string | null,
  startsAt: string,
  endsAt: string,
): ObligatoryDayEvent {
  return {
    eventId: id,
    chapterId,
    scope: chapterId ? 'chapter' : 'national',
    day,
    title: { en: id, bg: id },
    startsAt,
    endsAt,
  };
}

const comfort = OBLIGATORY_DAYS.find((d) => d.id === 'comfort')!;

describe('the seven days', () => {
  it('has seven ids with unique orders 1 to 7', () => {
    expect(OBLIGATORY_DAYS.map((d) => d.id)).toEqual([...OBLIGATORY_DAY_IDS]);
    expect(OBLIGATORY_DAYS.map((d) => d.order)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(isObligatoryDayId('comfort')).toBe(true);
    expect(isObligatoryDayId('nope')).toBe(false);
    expect(isObligatoryDayId(null)).toBe(false);
  });

  it('has names and texts in both languages', () => {
    const { en, bg } = buildResources();
    for (const id of OBLIGATORY_DAY_IDS) {
      for (const tree of [en, bg]) {
        const get = (key: string) =>
          key.split('.').reduce<unknown>((n, k) => (n as Record<string, unknown>)?.[k], tree);
        expect(get(labelKeys.obligatoryDay(id))).toEqual(expect.any(String));
        expect(get(`obligatoryDays.days.${id}.purpose`)).toEqual(expect.any(String));
        expect(get(`obligatoryDays.days.${id}.description`)).toEqual(expect.any(String));
      }
    }
  });
});

describe('isInSeason', () => {
  it('is true only for Day of Comfort from 15 November to 31 December', () => {
    const at = (iso: string) => {
      setClock(new Date(iso));
      return OBLIGATORY_DAYS.filter((d) => isInSeason(d, new Date(iso))).map((d) => d.id);
    };
    expect(at('2026-11-14T12:00:00Z')).toEqual([]);
    expect(at('2026-11-15T12:00:00Z')).toEqual(['comfort']);
    expect(at('2026-12-31T12:00:00Z')).toEqual(['comfort']);
    expect(at('2027-01-01T12:00:00Z')).toEqual([]);
    for (const month of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
      const date = new Date(Date.UTC(2026, month - 1, 15, 12));
      expect(isInSeason(comfort, date)).toBe(false);
    }
    expect(isInSeason(OBLIGATORY_DAYS[0]!, new Date('2026-12-01T12:00:00Z'))).toBe(false);
  });

  it('follows the Sofia calendar date', () => {
    // 14 November 22:30 UTC is already 15 November in Sofia (UTC+2).
    expect(isInSeason(comfort, new Date('2026-11-14T22:30:00Z'))).toBe(true);
  });
});

describe('sofiaYear', () => {
  it('moves to the next year before UTC does', () => {
    expect(sofiaYear(new Date('2026-12-31T21:30:00Z'))).toBe(2026);
    expect(sofiaYear(new Date('2026-12-31T22:30:00Z'))).toBe(2027);
  });
});

describe('dayProgress', () => {
  const cell = (rows: ReturnType<typeof dayProgress>, day: ObligatoryDayId) =>
    rows.find((r) => r.day === day)!;

  it('starts with none for every day', () => {
    const rows = dayProgress([], 'ch-1', NOW);
    expect(rows).toHaveLength(7);
    expect(rows.every((r) => r.state === 'none' && r.event === null)).toBe(true);
  });

  it('prefers held over planned and picks the latest held and earliest planned', () => {
    const events = [
      ev('a', 'comfort', 'ch-1', '2026-02-01T10:00:00Z', '2026-02-01T12:00:00Z'),
      ev('b', 'comfort', 'ch-1', '2026-05-01T10:00:00Z', '2026-05-01T12:00:00Z'),
      ev('c', 'comfort', 'ch-1', '2026-09-01T10:00:00Z', '2026-09-01T12:00:00Z'),
      ev('d', 'parents', 'ch-1', '2026-11-01T10:00:00Z', '2026-11-01T12:00:00Z'),
      ev('e', 'parents', 'ch-1', '2026-10-01T10:00:00Z', '2026-10-01T12:00:00Z'),
    ];
    const rows = dayProgress(events, 'ch-1', NOW);
    expect(cell(rows, 'comfort')).toMatchObject({ state: 'held' });
    expect(cell(rows, 'comfort').event?.eventId).toBe('b');
    expect(cell(rows, 'parents').state).toBe('planned');
    expect(cell(rows, 'parents').event?.eventId).toBe('e');
  });

  it('ignores other chapters for a chapter and chapters for the national row', () => {
    const events = [
      ev('x', 'patriots', 'ch-2', '2026-02-01T10:00:00Z', '2026-02-01T12:00:00Z'),
      ev('n', 'devotional', null, '2026-02-01T10:00:00Z', '2026-02-01T12:00:00Z'),
    ];
    const ch1 = dayProgress(events, 'ch-1', NOW);
    expect(ch1.every((r) => r.state === 'none')).toBe(true);
    const national = dayProgress(events, null, NOW);
    expect(cell(national, 'devotional').state).toBe('held');
    expect(cell(national, 'patriots').state).toBe('none');
  });
});

describe('overviewRows', () => {
  it('has one row per active chapter in order, then the national row', () => {
    const chapters = [
      { id: 'ch-1', status: 'active' },
      { id: 'ch-9', status: 'inactive' },
      { id: 'ch-2', status: 'active' },
    ];
    const rows = overviewRows(
      [ev('x', 'patriots', 'ch-2', '2026-02-01T10:00:00Z', '2026-02-01T12:00:00Z')],
      chapters,
      NOW,
    );
    expect(rows.map((r) => r.chapterId)).toEqual(['ch-1', 'ch-2', null]);
    expect(rows[1]!.cells.find((c) => c.day === 'patriots')?.state).toBe('held');
    expect(rows[0]!.cells).toHaveLength(7);
  });
});
