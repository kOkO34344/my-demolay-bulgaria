import type { AttendanceEntry, AttendanceInput, AttendanceStatus, ID } from '@/domain';

/** Unsaved edits: person id to the chosen status. */
export type AttendanceDraft = Readonly<Record<ID, AttendanceStatus>>;

/** The status shown for a row: the unsaved choice, else the saved record, else nothing. */
export function effectiveStatus(
  entry: AttendanceEntry,
  draft: AttendanceDraft,
): AttendanceStatus | null {
  return draft[entry.person.id] ?? entry.record?.status ?? null;
}

/** Only the rows whose chosen status differs from the saved one. */
export function diffAttendance(
  entries: readonly AttendanceEntry[],
  draft: AttendanceDraft,
): AttendanceInput[] {
  const changes: AttendanceInput[] = [];
  for (const entry of entries) {
    const status = draft[entry.person.id];
    if (status && status !== entry.record?.status)
      changes.push({ userId: entry.person.id, status });
  }
  return changes;
}

export interface AttendanceSummaryCounts {
  present: number;
  absent: number;
  excused: number;
  unmarked: number;
  going: number;
}

export function summarize(
  entries: readonly AttendanceEntry[],
  draft: AttendanceDraft,
): AttendanceSummaryCounts {
  const counts: AttendanceSummaryCounts = {
    present: 0,
    absent: 0,
    excused: 0,
    unmarked: 0,
    going: 0,
  };
  for (const entry of entries) {
    const status = effectiveStatus(entry, draft);
    if (status) counts[status] += 1;
    else counts.unmarked += 1;
    if (entry.rsvp === 'going') counts.going += 1;
  }
  return counts;
}

/** Everyone who replied going and has neither a saved record nor an unsaved choice becomes present. */
export function markGoingPresent(
  entries: readonly AttendanceEntry[],
  draft: AttendanceDraft,
): AttendanceDraft {
  const next: Record<ID, AttendanceStatus> = { ...draft };
  for (const entry of entries) {
    if (entry.rsvp === 'going' && effectiveStatus(entry, draft) === null) {
      next[entry.person.id] = 'present';
    }
  }
  return next;
}

/** Every row with no saved record and no unsaved choice becomes absent (whole sheet). */
export function markUnmarkedAbsent(
  entries: readonly AttendanceEntry[],
  draft: AttendanceDraft,
): { draft: AttendanceDraft; changed: number } {
  const next: Record<ID, AttendanceStatus> = { ...draft };
  let changed = 0;
  for (const entry of entries) {
    if (effectiveStatus(entry, draft) === null) {
      next[entry.person.id] = 'absent';
      changed += 1;
    }
  }
  return { draft: changed === 0 ? draft : next, changed };
}

/** Drops draft rows that now equal the saved status (after a refetch). */
export function pruneDraft(
  entries: readonly AttendanceEntry[],
  draft: AttendanceDraft,
): AttendanceDraft {
  const known = new Map(entries.map((entry) => [entry.person.id, entry]));
  const next: Record<ID, AttendanceStatus> = {};
  for (const [id, status] of Object.entries(draft)) {
    const entry = known.get(id);
    if (entry && entry.record?.status !== status) next[id] = status;
  }
  return next;
}
