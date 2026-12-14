import type { AttendanceEntry, Event } from '@/domain';

import { hasEventStarted } from './events';

/** How far back an event without recorded attendance still counts as a gap. */
export const ATTENDANCE_GAP_WINDOW_DAYS = 60;
/** The most gaps the workspace and `useAttendanceGaps` return (newest first). */
export const ATTENDANCE_GAP_LIMIT = 10;

const DAY_MS = 86_400_000;

/** The event started inside the gap window (published, started, at most 60 days ago). */
export function isInAttendanceGapWindow(event: Pick<Event, 'status' | 'startsAt'>, now: Date) {
  if (event.status !== 'published' || !hasEventStarted(event, now)) return false;
  return now.getTime() - new Date(event.startsAt).getTime() <= ATTENDANCE_GAP_WINDOW_DAYS * DAY_MS;
}

/**
 * Attendance is missing: a published event that started in the last 60 days and whose sheet has no
 * recorded row at all (a partly recorded sheet is not a gap).
 */
export function isAttendanceGap(
  event: Pick<Event, 'status' | 'startsAt'>,
  entries: readonly Pick<AttendanceEntry, 'record'>[],
  now: Date,
): boolean {
  return (
    isInAttendanceGapWindow(event, now) &&
    entries.length > 0 &&
    entries.every((entry) => entry.record === null)
  );
}
