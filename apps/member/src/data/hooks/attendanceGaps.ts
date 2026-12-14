import { useQueries } from '@tanstack/react-query';

import { usePolicy } from '@/auth';
import { repositories } from '@/data/registry';
import type { AttendanceEntry, EventView } from '@/domain';
import { ATTENDANCE_GAP_LIMIT, isAttendanceGap, isInAttendanceGapWindow } from '@/domain/rules';
import { clock } from '@/lib/clock';

import { useEvents } from './events';
import { queryKeys } from './queryKeys';

/**
 * Published events from the last 60 days that the viewer may manage and whose attendance sheet has
 * no record yet, newest first, at most ATTENDANCE_GAP_LIMIT (the cap is applied after the gap
 * filter). Composed from `list` and `listAttendance`; the sheet queries share the keys of
 * `useAttendance`, so each sheet is fetched once per cache window.
 * Queries only events that pass `canViewAttendance` and `canManageAttendance`, so it never meets a ForbiddenError.
 */
export function useAttendanceGaps(options?: { enabled?: boolean }): {
  data: EventView[] | undefined;
  isPending: boolean;
  isError: boolean;
} {
  const policy = usePolicy();
  const enabled = options?.enabled ?? true;
  const events = useEvents({ when: 'past' }, { enabled });
  const now = clock.now();
  const candidates = (events.data ?? []).filter(
    (event) =>
      isInAttendanceGapWindow(event, now) &&
      policy.canViewAttendance(event) &&
      policy.canManageAttendance(event),
  );

  return useQueries({
    queries: candidates.map((event) => ({
      queryKey: queryKeys.events.attendance(event.id),
      queryFn: () => repositories.events.listAttendance(event.id),
      enabled,
    })),
    combine: (results) => {
      const sheets: Array<AttendanceEntry[] | undefined> = results.map((r) => r.data);
      const isPending =
        !events.data || results.some((r) => r.isPending && r.fetchStatus !== 'idle');
      const isError = events.isError || results.some((r) => r.isError);
      const data = isPending
        ? undefined
        : candidates
            .filter((event, index) => {
              const entries = sheets[index];
              return entries !== undefined && isAttendanceGap(event, entries, now);
            })
            .sort((a, b) => Date.parse(b.startsAt) - Date.parse(a.startsAt))
            .slice(0, ATTENDANCE_GAP_LIMIT);
      return { data, isPending: enabled && isPending, isError };
    },
  });
}
