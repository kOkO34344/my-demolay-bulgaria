import { describe, expect, it } from 'vitest';

import type { AttendanceEntry, AttendanceStatus, RsvpStatus } from '@/domain';

import {
  diffAttendance,
  markGoingPresent,
  markUnmarkedAbsent,
  pruneDraft,
  summarize,
} from './attendanceForm';

function row(id: string, rsvp: RsvpStatus | null, saved?: AttendanceStatus): AttendanceEntry {
  return {
    person: { id, displayName: { en: id, bg: id }, avatarUrl: null },
    chapterId: 'ch-1',
    rsvp,
    record: saved
      ? {
          id: `e:${id}`,
          eventId: 'e',
          userId: id,
          status: saved,
          recordedBy: 'x',
          recordedAt: '2026-01-01T00:00:00Z',
        }
      : null,
  };
}

const entries = [
  row('a', 'going'),
  row('b', 'going', 'absent'),
  row('c', 'maybe'),
  row('d', null),
  row('e', 'not_going', 'present'),
];

describe('attendanceForm', () => {
  it('diffs only the changed rows', () => {
    expect(diffAttendance(entries, {})).toEqual([]);
    expect(diffAttendance(entries, { a: 'present', b: 'absent', e: 'excused' })).toEqual([
      { userId: 'a', status: 'present' },
      { userId: 'e', status: 'excused' },
    ]);
  });

  it('summarizes saved rows with the draft on top', () => {
    expect(summarize(entries, {})).toEqual({
      present: 1,
      absent: 1,
      excused: 0,
      unmarked: 3,
      going: 2,
    });
    expect(summarize(entries, { a: 'present', c: 'excused' })).toMatchObject({
      present: 2,
      excused: 1,
      unmarked: 1,
    });
  });

  it('marks going people without a record or choice as present', () => {
    expect(markGoingPresent(entries, {})).toEqual({ a: 'present' });
    expect(markGoingPresent(entries, { a: 'excused' })).toEqual({ a: 'excused' });
  });

  it('marks unmarked people absent and leaves recorded and chosen rows alone', () => {
    const result = markUnmarkedAbsent(entries, { c: 'excused' });
    expect(result.changed).toBe(2);
    expect(result.draft).toEqual({ c: 'excused', a: 'absent', d: 'absent' });
    const again = markUnmarkedAbsent(entries, result.draft);
    expect(again.changed).toBe(0);
    expect(again.draft).toBe(result.draft);
  });

  it('prunes draft rows that equal the saved status or no longer exist', () => {
    expect(pruneDraft(entries, { b: 'absent', a: 'present', gone: 'present' })).toEqual({
      a: 'present',
    });
  });
});
