import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';

import { repositories } from '@/data/registry';
import { idempotent } from '@/data/requestId';
import type {
  AttendanceEntry,
  AttendanceInput,
  EventCreateInput,
  EventImageInput,
  EventInput,
  EventListQuery,
  EventPromptList,
  EventView,
  ID,
  ObligatoryDayEvent,
  Participant,
  ParticipantTotals,
  ParticipantVisibility,
  RSVP,
  RsvpStatus,
} from '@/domain';

import { queryKeys } from './queryKeys';
import { invalidateDomains, type QueryOptions } from './utils';

/** Events list. Key: events.list(query) */
export function useEvents(query: EventListQuery = {}, options?: QueryOptions<EventView[]>) {
  return useQuery({
    queryKey: queryKeys.events.list(query),
    queryFn: () => repositories.events.list(query),
    placeholderData: (previous) => previous,
    ...options,
  });
}

/** One event (incl. myRsvp + totals). Key: events.detail(eventId) */
export function useEvent(eventId: ID | null | undefined, options?: QueryOptions<EventView>) {
  return useQuery({
    ...options,
    queryKey: queryKeys.events.detail(eventId ?? ''),
    queryFn: () => repositories.events.get(eventId ?? ''),
    enabled: !!eventId && (options?.enabled ?? true),
  });
}

/** The subject's RSVP. Key: events.myRsvp(eventId) */
export function useMyRsvp(eventId: ID | null | undefined, options?: QueryOptions<RSVP | null>) {
  return useQuery({
    ...options,
    queryKey: queryKeys.events.myRsvp(eventId ?? ''),
    queryFn: () => repositories.events.myRsvp(eventId ?? ''),
    enabled: !!eventId && (options?.enabled ?? true),
  });
}

/** Participant list — pass `enabled: canViewParticipants(...)`. Key: events.participants(eventId) */
export function useParticipants(
  eventId: ID | null | undefined,
  options?: QueryOptions<Participant[]>,
) {
  return useQuery({
    ...options,
    queryKey: queryKeys.events.participants(eventId ?? ''),
    queryFn: () => repositories.events.listParticipants(eventId ?? ''),
    enabled: !!eventId && (options?.enabled ?? true),
  });
}

/** Going / maybe / not going totals. Key: events.totals(eventId) */
export function useParticipantTotals(
  eventId: ID | null | undefined,
  options?: QueryOptions<ParticipantTotals>,
) {
  return useQuery({
    ...options,
    queryKey: queryKeys.events.totals(eventId ?? ''),
    queryFn: () => repositories.events.participantTotals(eventId ?? ''),
    enabled: !!eventId && (options?.enabled ?? true),
  });
}

/** Attendance sheet — pass `enabled: canViewAttendance(...)`. Key: events.attendance(eventId) */
export function useAttendance(
  eventId: ID | null | undefined,
  options?: QueryOptions<AttendanceEntry[]>,
) {
  return useQuery({
    ...options,
    queryKey: queryKeys.events.attendance(eventId ?? ''),
    queryFn: () => repositories.events.listAttendance(eventId ?? ''),
    enabled: !!eventId && (options?.enabled ?? true),
  });
}

/** Obligatory-day events of a Sofia calendar year. Key: events.obligatoryDayEvents(year) */
export function useObligatoryDayEvents(year: number, options?: QueryOptions<ObligatoryDayEvent[]>) {
  return useQuery({
    queryKey: queryKeys.events.obligatoryDayEvents(year),
    queryFn: () => repositories.events.obligatoryDayEvents(year),
    ...options,
  });
}

/** How often the home card asks again while the tab is visible (the placeholders another officer may have filled in). */
export const EVENT_PROMPTS_REFETCH_MS = 60_000;

/**
 * The placeholder events the caller may complete (M2i): the home card and `/events/fill`. Read on load and every 60
 * seconds while the tab is visible; an empty list for everyone without the permission. Key: events.prompts()
 */
export function useEventPrompts(options?: QueryOptions<EventPromptList>) {
  return useQuery({
    queryKey: queryKeys.events.prompts(),
    queryFn: () => repositories.events.myEventPrompts(),
    refetchInterval: EVENT_PROMPTS_REFETCH_MS,
    refetchIntervalInBackground: false,
    ...options,
  });
}

function onEventChanged(client: QueryClient, event: EventView): Promise<void> {
  client.setQueryData(queryKeys.events.detail(event.id), event);
  return invalidateDomains(client, [
    'events',
    'notifications',
    'audit',
    'translations',
    'chapters',
  ]);
}

function useEventCommand<V>(fn: (variables: V) => Promise<EventView>) {
  const client = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: (event) => onEventChanged(client, event) });
}

export const useCreateEvent = () =>
  useEventCommand((input: EventCreateInput) => idempotent(() => repositories.events.create(input)));
export const useUpdateEvent = () =>
  useEventCommand(({ eventId, input }: { eventId: ID; input: EventInput }) =>
    idempotent(() => repositories.events.update(eventId, input)),
  );
export const useAddEvent = () =>
  useEventCommand((input: EventInput) => idempotent(() => repositories.events.addEvent(input)));
export const useFillEventDetails = () =>
  useEventCommand(
    ({ eventId, input, revision }: { eventId: ID; input: EventInput; revision: number }) =>
      idempotent(() => repositories.events.fillEventDetails(eventId, input, revision)),
  );
export const useDismissPlaceholder = () =>
  useEventCommand(
    ({ eventId, reason, revision }: { eventId: ID; reason: string; revision: number }) =>
      idempotent(() => repositories.events.dismissPlaceholder(eventId, reason, revision)),
  );
export const usePublishEvent = () =>
  useEventCommand((eventId: ID) => idempotent(() => repositories.events.publish(eventId)));
export const useCancelEvent = () =>
  useEventCommand(({ eventId, reason }: { eventId: ID; reason: string }) =>
    idempotent(() => repositories.events.cancel(eventId, reason)),
  );
export const useSetEventImage = () =>
  useEventCommand(({ eventId, image }: { eventId: ID; image: EventImageInput | null }) =>
    idempotent(() => repositories.events.setImage(eventId, image)),
  );
export const useSetParticipantVisibility = () =>
  useEventCommand(({ eventId, visibility }: { eventId: ID; visibility: ParticipantVisibility }) =>
    idempotent(() => repositories.events.setParticipantVisibility(eventId, visibility)),
  );
export const useSetEventCapacity = () =>
  useEventCommand(({ eventId, capacity }: { eventId: ID; capacity: number | null }) =>
    idempotent(() => repositories.events.setCapacity(eventId, capacity)),
  );

/**
 * RSVP for the signed-in member. Optimistic: the cached event's `myRsvp` flips immediately and
 * rolls back on error (a `ConflictError` such as `eventFull`; the screen shows its message). Either
 * way the events are refetched afterwards, so the totals that another member just changed refresh
 * (logic bug 4). An RSVP is not an audited write and carries no request id.
 */
export function useRsvp() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ eventId, status }: { eventId: ID; status: RsvpStatus }) =>
      repositories.events.rsvp(eventId, status),
    onMutate: async ({ eventId, status }) => {
      const key = queryKeys.events.detail(eventId);
      await client.cancelQueries({ queryKey: key });
      const previous = client.getQueryData<EventView>(key);
      if (previous) client.setQueryData<EventView>(key, { ...previous, myRsvp: status });
      return { previous };
    },
    onError: (_error, { eventId }, context) => {
      if (context?.previous)
        client.setQueryData(queryKeys.events.detail(eventId), context.previous);
    },
    onSuccess: (event) => client.setQueryData(queryKeys.events.detail(event.id), event),
    onSettled: () => invalidateDomains(client, ['events', 'notifications']),
  });
}

/** Bulk attendance upsert. */
export function useRecordAttendance() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ eventId, records }: { eventId: ID; records: AttendanceInput[] }) =>
      idempotent(() => repositories.events.recordAttendance(eventId, records)),
    onSuccess: (entries, { eventId }) => {
      client.setQueryData(queryKeys.events.attendance(eventId), entries);
      return invalidateDomains(client, ['events', 'notifications', 'audit']);
    },
  });
}

export function useAddEventNote() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ eventId, body }: { eventId: ID; body: string }) =>
      idempotent(() => repositories.events.addNote(eventId, body)),
    onSuccess: (_note, { eventId }) => {
      void client.invalidateQueries({ queryKey: queryKeys.events.detail(eventId) });
      return invalidateDomains(client, ['audit']);
    },
  });
}

/** Resolves with mock .ics content; the UI turns it into a file download. */
export function useExportEventCalendar() {
  return useMutation({
    mutationFn: (eventId: ID) => repositories.events.exportCalendar(eventId),
  });
}
