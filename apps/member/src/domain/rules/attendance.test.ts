import { describe, expect, it } from 'vitest';

import {
  ATTENDANCE_GAP_LIMIT,
  ATTENDANCE_GAP_WINDOW_DAYS,
  isAttendanceGap,
  isInAttendanceGapWindow,
} from './attendance';

const NOW = new Date('2026-12-14T09:00:00.000Z');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();
const published = (days: number) => ({ status: 'published' as const, startsAt: daysAgo(days) });
const unmarked = [{ record: null }, { record: null }];
const marked = { record: { status: 'present' } } as never;

describe('isAttendanceGap', () => {
  it('pins the constants', () => {
    expect(ATTENDANCE_GAP_WINDOW_DAYS).toBe(60);
    expect(ATTENDANCE_GAP_LIMIT).toBe(10);
  });

  it.each([
    [59, true],
    [60, true],
    [61, false],
  ])('an event %s days old: gap is %s', (days, expected) => {
    expect(isAttendanceGap(published(days), unmarked, NOW)).toBe(expected);
  });

  it('is not a gap before the event starts', () => {
    expect(isAttendanceGap(published(-1), unmarked, NOW)).toBe(false);
    expect(isInAttendanceGapWindow(published(-1), NOW)).toBe(false);
  });

  it('is not a gap for a cancelled event or a draft', () => {
    expect(isAttendanceGap({ ...published(5), status: 'cancelled' }, unmarked, NOW)).toBe(false);
    expect(isAttendanceGap({ ...published(5), status: 'draft' }, unmarked, NOW)).toBe(false);
  });

  it('is not a gap when any row is recorded, and an empty sheet is not a gap (nobody to record)', () => {
    expect(isAttendanceGap(published(5), [...unmarked, marked], NOW)).toBe(false);
    expect(isAttendanceGap(published(5), [], NOW)).toBe(false);
  });
});
