import { z } from 'zod';

import {
  eventAttendanceRowSchema,
  eventListSchema,
  eventNoteSchema,
  eventParticipantSchema,
  eventPromptListSchema,
  eventViewSchema,
  obligatoryDayEventListSchema,
  rsvpResultSchema,
} from '@db/contracts/events';

import { ApiUnavailableError, ConflictError, NotFoundError, ValidationError } from '@/data/errors';
import type { EventRepository } from '@/data/repositories';
import { deriveRequestId, currentRequestId, newRequestId, withRequestId } from '@/data/requestId';
import type { AttendanceEntry, EventListQuery, EventView, ID, Participant, RSVP } from '@/domain';
import { buildCalendar } from '@/domain/rules/calendar';
import { clock } from '@/lib/clock';
import { STORAGE_KEYS, sessionStore } from '@/lib/storage';

import { isUuid, toIsoDateTime } from '../dto';
import { toSupabaseError } from '../errors';
import { fetchAllPages, unwrapItems } from '../paging';
import { callRpc, type SupabaseDeps } from '../rpc';
import { cleanPhoto } from '../functions';
import { dataUrlToBlob, removeObjects, uploadObject } from '../storage';

/** `list_events` returns at most 100 a page; the screens get every page up to 1000 rows. */
const PAGE_SIZE = 100;

const EXTENSIONS: Readonly<Record<string, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

type EventDto = z.infer<typeof eventViewSchema>;

const participantListSchema = z.array(eventParticipantSchema);
const attendanceListSchema = z.array(eventAttendanceRowSchema);

function requestLanguage(): 'en' | 'bg' {
  return sessionStore.get(STORAGE_KEYS.language) === 'bg' ? 'bg' : 'en';
}

/** The `list_events` argument for a screen query (E1: the mock's defaults are kept here). */
function listArguments(query: EventListQuery): Record<string, unknown> {
  const status = query.status && query.status !== 'all' ? query.status : undefined;
  const entries: Array<[string, unknown]> = [
    ['when', query.when ?? 'upcoming'],
    ['scope', query.scope && query.scope !== 'all' ? query.scope : undefined],
    ['chapterId', query.chapterId || undefined],
    ['category', query.category && query.category !== 'all' ? query.category : undefined],
    ['month', query.month || undefined],
    ['search', query.search?.trim() || undefined],
    ['status', status],
  ];
  return Object.fromEntries(entries.filter(([, value]) => value !== undefined));
}

/**
 * Supabase implementation of `EventRepository`: every read and write goes through the M3 RPCs
 * (`list_events`, `get_event`, `create_event`, ...) so RLS and the access rules stay in SQL. The
 * adapter adds what SQL does not: the mock's list defaults, signed image URLs, generated event ids
 * and the re-reads that turn `{ status, totals }` and similar results into an `EventView`.
 */
export function createSupabaseEventRepository(deps: SupabaseDeps): EventRepository {
  /**
   * The copy `avatar-resize` makes of an upload (no EXIF or GPS data, at most 1600 pixels). Without the
   * function (switched off or not deployed) the upload itself is kept: the browser has already re-encoded it.
   * Any other refusal removes the upload and is shown.
   */
  async function cleaned(path: string): Promise<string> {
    try {
      return (await cleanPhoto(deps, 'event-images', path)).path;
    } catch (error) {
      if (error instanceof ApiUnavailableError) return path;
      await removeObjects(deps.client, 'event-images', [path]).catch(() => undefined);
      throw error;
    }
  }

  /** The event as the database returns it (image and avatar are still storage paths). */
  async function rawEvent(eventId: ID): Promise<EventDto> {
    if (!isUuid(eventId)) throw new NotFoundError('event', eventId);
    return callRpc(
      deps,
      'get_event',
      { p_event_id: eventId },
      { entity: { type: 'event', id: eventId }, contract: eventViewSchema },
    );
  }

  /** Signs the images, the gallery photos and the organizers' avatars of a batch of events (one call per bucket). */
  async function toViews(dtos: EventDto[]): Promise<EventView[]> {
    if (dtos.length === 0) return [];
    const imagePaths = dtos.flatMap((dto) => [
      ...(dto.imageUrl ? [dto.imageUrl] : []),
      ...dto.photos.map((photo) => photo.path),
    ]);
    const [images, organizers] = await Promise.all([
      deps.signer.signMany('event-images', imagePaths),
      deps.signer.signPersonRefs(dtos.map((dto) => dto.organizer)),
    ]);
    return dtos.map((dto, index) => ({
      ...dto,
      imageUrl: dto.imageUrl ? (images.get(dto.imageUrl) ?? null) : null,
      // A photo whose file cannot be signed is left out rather than shown broken.
      photos: dto.photos.flatMap((photo) => {
        const url = images.get(photo.path);
        return url ? [{ id: photo.id, url, position: photo.position, caption: photo.caption }] : [];
      }),
      organizer: organizers[index] ?? dto.organizer,
    }));
  }

  async function toView(dto: EventDto): Promise<EventView> {
    const [view] = await toViews([dto]);
    return view as EventView;
  }

  async function currentUserId(): Promise<string> {
    const { data } = await deps.client.auth.getSession();
    const id = data.session?.user.id;
    if (!id) throw toSupabaseError({ name: 'AuthSessionMissingError', status: 401 });
    return id;
  }

  async function attendanceSheet(eventId: ID): Promise<AttendanceEntry[]> {
    const rows = await callRpc(
      deps,
      'event_attendance_sheet',
      { p_event_id: eventId },
      { entity: { type: 'event', id: eventId }, contract: attendanceListSchema },
    );
    return deps.signer.signPersonRefs(unwrapItems(rows) as AttendanceEntry[]);
  }

  async function command(
    name: string,
    eventId: ID,
    args: Record<string, unknown> = {},
  ): Promise<EventView> {
    if (!isUuid(eventId)) throw new NotFoundError('event', eventId);
    const dto = await callRpc(
      deps,
      name,
      { p_event_id: eventId, ...args },
      { audited: true, entity: { type: 'event', id: eventId }, contract: eventViewSchema },
    );
    return toView(dto);
  }

  return {
    async list(query = {}) {
      const base = listArguments(query);
      const rows = await fetchAllPages(
        async ({ offset }) => {
          const page = await callRpc(
            deps,
            'list_events',
            { p_query: { ...base, limit: PAGE_SIZE, offset } },
            { contract: eventListSchema },
          );
          return { items: page.items, total: page.total };
        },
        { pageSize: PAGE_SIZE },
      );
      // The mock hides drafts unless the screen asks for management views (and keeps cancelled
      // events); SQL has no such switch, so the adapter filters the page it was given.
      const includeDrafts = query.includeUnpublished === true || query.status === 'draft';
      const visible = includeDrafts ? rows : rows.filter((row) => row.status !== 'draft');
      // SQL sorts by start ascending; the mock lists past events newest first.
      const ordered = (query.when ?? 'upcoming') === 'past' ? [...visible].reverse() : visible;
      return toViews(ordered);
    },

    async get(eventId) {
      return toView(await rawEvent(eventId));
    },

    async create(input) {
      const { publish, ...payload } = input;
      const dto = await callRpc(
        deps,
        'create_event',
        // The id is generated here so the editor can attach the image to the new event next.
        { p_input: payload, p_publish: publish, p_event_id: newRequestId() },
        { audited: true, contract: eventViewSchema },
      );
      return toView(dto);
    },

    async update(eventId, input) {
      if (!isUuid(eventId)) throw new NotFoundError('event', eventId);
      const dto = await callRpc(
        deps,
        'update_event',
        { p_event_id: eventId, p_input: input },
        { audited: true, entity: { type: 'event', id: eventId }, contract: eventViewSchema },
      );
      return toView(dto);
    },

    async addEvent(input) {
      const dto = await callRpc(
        deps,
        'add_event',
        // The id is generated here, as for `create_event`, so a retried call writes once.
        { p_input: input, p_event_id: newRequestId() },
        { audited: true, contract: eventViewSchema },
      );
      return toView(dto);
    },

    fillEventDetails: (eventId, input, expectedRevision) =>
      command('fill_event_details', eventId, {
        p_input: input,
        p_expected_revision: expectedRevision,
      }),

    dismissPlaceholder: (eventId, reason, expectedRevision) =>
      command('dismiss_event_placeholder', eventId, {
        p_reason: reason,
        p_expected_revision: expectedRevision,
      }),

    myEventPrompts: () =>
      callRpc(deps, 'my_event_prompts', {}, { contract: eventPromptListSchema }),

    publish: (eventId) => command('publish_event', eventId),

    cancel: (eventId, reason) => command('cancel_event', eventId, { p_reason: reason }),

    setCapacity: (eventId, capacity) =>
      command('set_event_capacity', eventId, { p_capacity: capacity }),

    setParticipantVisibility: (eventId, visibility) =>
      command('set_participant_visibility', eventId, { p_visibility: visibility }),

    async setImage(eventId, image) {
      if (!isUuid(eventId)) throw new NotFoundError('event', eventId);
      // The request id is read before the first await; the one audited call here uses a derived id
      // so it can never collide with the id of the action that created the event.
      const base = currentRequestId();
      const requestId = base ? deriveRequestId(base, 'event-image') : null;
      const current = await rawEvent(eventId);
      // The editor hands back the signed URL it is showing when the picture did not change.
      if (image !== null && /^(https?:|blob:)/i.test(image.src)) return toView(current);
      const previous = current.imageUrl;

      let path: string | null = null;
      if (image !== null) {
        const blob = dataUrlToBlob(image.src);
        const extension = EXTENSIONS[blob.type];
        if (!extension) throw new ValidationError({ file: 'validation.invalid' });
        path = `events/${eventId}/${newRequestId()}.${extension}`;
        await uploadObject(deps.client, 'event-images', path, blob);
        path = await cleaned(path);
      }

      let dto: EventDto;
      try {
        const write = () =>
          callRpc(
            deps,
            'set_event_image',
            { p_event_id: eventId, p_path: path },
            { audited: true, entity: { type: 'event', id: eventId }, contract: eventViewSchema },
          );
        dto = requestId ? await withRequestId(requestId, write) : await write();
      } catch (error) {
        // The write failed: the new object is unreferenced, remove it (best effort).
        if (path) await removeObjects(deps.client, 'event-images', [path]).catch(() => undefined);
        throw error;
      }
      // An imported event's cover is its first gallery photo: that file stays, the gallery still lists it.
      const inGallery = current.photos.some((photo) => photo.path === previous);
      if (previous && previous !== path && !inGallery) {
        await removeObjects(deps.client, 'event-images', [previous]).catch(() => undefined);
      }
      return toView(dto);
    },

    async obligatoryDayEvents(year) {
      if (!Number.isInteger(year) || year < 2000 || year > 2100) {
        throw new ValidationError({ year: 'validation.invalid' });
      }
      const result = await callRpc(
        deps,
        'obligatory_day_events',
        { p_year: year },
        { contract: obligatoryDayEventListSchema },
      );
      return unwrapItems(result);
    },

    async rsvp(eventId, status) {
      if (!isUuid(eventId)) throw new NotFoundError('event', eventId);
      // `{ status, totals }` is not an `EventView`: the event is read again for the screen.
      await callRpc(
        deps,
        'rsvp_set',
        { p_event_id: eventId, p_status: status },
        { entity: { type: 'event', id: eventId }, contract: rsvpResultSchema },
      );
      return toView(await rawEvent(eventId));
    },

    async myRsvp(eventId): Promise<RSVP | null> {
      if (!isUuid(eventId)) throw new NotFoundError('event', eventId);
      const userId = await currentUserId();
      const { data, error } = await deps.client
        .from('rsvps')
        .select('event_id, user_id, status, responded_at')
        .eq('event_id', eventId)
        .eq('user_id', userId);
      if (error) throw toSupabaseError(error, { type: 'event', id: eventId });
      const row = (data ?? [])[0];
      if (!row) return null;
      return {
        id: `${row.event_id}:${row.user_id}`,
        eventId: row.event_id,
        userId: row.user_id,
        status: row.status as RSVP['status'],
        respondedAt: toIsoDateTime(row.responded_at),
      };
    },

    async listParticipants(eventId): Promise<Participant[]> {
      if (!isUuid(eventId)) throw new NotFoundError('event', eventId);
      const rows = await callRpc(
        deps,
        'event_participants',
        { p_event_id: eventId },
        { entity: { type: 'event', id: eventId }, contract: participantListSchema },
      );
      return deps.signer.signPersonRefs(unwrapItems(rows) as Participant[]);
    },

    async participantTotals(eventId) {
      return (await rawEvent(eventId)).totals;
    },

    async listAttendance(eventId) {
      if (!isUuid(eventId)) throw new NotFoundError('event', eventId);
      return attendanceSheet(eventId);
    },

    async recordAttendance(eventId, records) {
      if (!isUuid(eventId)) throw new NotFoundError('event', eventId);
      // The write returns the event; the screens want the sheet.
      await callRpc(
        deps,
        'record_attendance',
        { p_event_id: eventId, p_records: records },
        { audited: true, entity: { type: 'event', id: eventId }, contract: eventViewSchema },
      );
      return attendanceSheet(eventId);
    },

    async addNote(eventId, body) {
      if (!isUuid(eventId)) throw new NotFoundError('event', eventId);
      return callRpc(
        deps,
        'add_event_note',
        { p_event_id: eventId, p_body: body },
        { audited: true, entity: { type: 'event', id: eventId }, contract: eventNoteSchema },
      );
    },

    async exportCalendar(eventId) {
      const dto = await rawEvent(eventId);
      if (dto.status === 'draft') throw new ConflictError('eventsDb.errors.invalidTransition');
      return buildCalendar(dto, { language: requestLanguage(), now: clock.nowIso() });
    },
  };
}
