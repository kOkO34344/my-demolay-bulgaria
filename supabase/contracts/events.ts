import { z } from 'zod';

import { personRefSchema } from './foundation';

/**
 * Events contracts: exact key sets (`*_FIELDS`) and strict zod schemas the shape check parses RPC output
 * with. The TS domain types are not edited in M3; the differences from them are overrides (M4 prerequisites):
 *  - `translations` carries a locale key only when that locale has text (partial per locale);
 *  - `imageUrl`, `photos[].path` and `organizer.avatarUrl` hold storage paths until the adapter signs them;
 *  - `photos` is the whole gallery from `get_event` and the cover only from `list_events` (`photoCount` is the total);
 *  - `location.url` is null for callers who may not see the meeting link;
 *  - the `.ics` builder and `eventReadyIssues` stay client side (M4).
 */

export const EVENT_VIEW_FIELDS = [
  'id',
  'status',
  'scope',
  'chapterId',
  'category',
  'translations',
  'translationStatus',
  'startsAt',
  'endsAt',
  'registrationDeadline',
  'location',
  'organizerId',
  'capacity',
  'participantVisibility',
  'obligatoryDay',
  'notes',
  'cancelledReason',
  'cancelledAt',
  'publishedAt',
  'imageUrl',
  'datePrecision',
  'photoCount',
  'photos',
  'createdBy',
  'createdAt',
  'updatedAt',
  'organizer',
  'chapterName',
  'myRsvp',
  'totals',
  'needsDetails',
  'revision',
  'addedByMember',
] as const;
export const EVENT_TOTALS_FIELDS = [
  'going',
  'maybe',
  'notGoing',
  'capacity',
  'spotsLeft',
  'isFull',
] as const;
export const EVENT_PARTICIPANT_FIELDS = ['person', 'chapterId', 'status', 'respondedAt'] as const;
export const EVENT_ATTENDANCE_SHEET_FIELDS = ['person', 'chapterId', 'rsvp', 'record'] as const;
export const OBLIGATORY_DAY_EVENT_FIELDS = [
  'eventId',
  'chapterId',
  'scope',
  'day',
  'title',
  'startsAt',
  'endsAt',
] as const;
/** `my_event_prompts` (M2i): the placeholders an officer is asked to complete. */
export const EVENT_PROMPT_FIELDS = [
  'eventId',
  'chapterId',
  'scope',
  'startsAt',
  'titleBg',
  'titleEn',
  'revision',
] as const;
export const EVENT_PHOTO_FIELDS = ['id', 'path', 'position', 'caption'] as const;
export const EVENT_NOTE_FIELDS = ['id', 'authorId', 'body', 'createdAt'] as const;

const id = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
const isoDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
const localized = z.strictObject({ en: z.string(), bg: z.string() });
const translationText = z.strictObject({
  title: z.string(),
  summary: z.string(),
  description: z.string(),
});
const translationStatus = z.enum(['missing', 'needs_review', 'reviewed']);
const rsvpStatus = z.enum(['going', 'maybe', 'not_going']);
const obligatoryDay = z.enum([
  'frank_land',
  'comfort',
  'patriots',
  'devotional',
  'educational',
  'parents',
  'government',
]);

export const eventTotalsSchema = z.strictObject({
  going: z.number().int(),
  maybe: z.number().int(),
  notGoing: z.number().int(),
  capacity: z.number().int().nullable(),
  spotsLeft: z.number().int().nullable(),
  isFull: z.boolean(),
});

export const eventNoteSchema = z.strictObject({
  id,
  authorId: id,
  body: z.string().min(1),
  createdAt: isoDateTime,
});

export const eventPhotoSchema = z.strictObject({
  id,
  path: z.string().min(1),
  position: z.number().int().min(0),
  caption: localized,
});

export const eventViewSchema = z.strictObject({
  id,
  status: z.enum(['draft', 'published', 'cancelled']),
  scope: z.enum(['national', 'chapter']),
  chapterId: id.nullable(),
  category: z.enum([
    'meeting',
    'ceremony',
    'service',
    'social',
    'education',
    'fundraiser',
    'conference',
    'sports',
  ]),
  translations: z.strictObject({
    en: translationText.optional(),
    bg: translationText.optional(),
  }),
  translationStatus: z.strictObject({ en: translationStatus, bg: translationStatus }),
  startsAt: isoDateTime,
  endsAt: isoDateTime,
  registrationDeadline: isoDateTime.nullable(),
  location: z.strictObject({
    name: localized,
    address: localized,
    online: z.boolean(),
    url: z.string().nullable(),
  }),
  // null for an event a member added, unless the caller is its creator or a manager (M2i)
  organizerId: id.nullable(),
  capacity: z.number().int().nullable(),
  participantVisibility: z.enum(['members', 'organizers']),
  obligatoryDay: obligatoryDay.nullable(),
  notes: z.array(eventNoteSchema),
  cancelledReason: z.string().nullable(),
  cancelledAt: isoDateTime.nullable(),
  publishedAt: isoDateTime.nullable(),
  imageUrl: z.string().nullable(),
  datePrecision: z.enum(['exact', 'month']),
  photoCount: z.number().int().min(0),
  photos: z.array(eventPhotoSchema),
  createdBy: id.nullable(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
  organizer: personRefSchema.nullable(),
  chapterName: localized.nullable(),
  myRsvp: rsvpStatus.nullable(),
  totals: eventTotalsSchema,
  needsDetails: z.boolean(),
  revision: z.number().int().min(1),
  addedByMember: z.boolean(),
});

export const eventPromptListSchema = z.strictObject({
  total: z.number().int().min(0),
  items: z.array(
    z.strictObject({
      eventId: id,
      chapterId: id.nullable(),
      scope: z.enum(['national', 'chapter']),
      startsAt: isoDateTime,
      titleBg: z.string().nullable(),
      titleEn: z.string().nullable(),
      revision: z.number().int().min(1),
    }),
  ),
});

export const eventListSchema = z.strictObject({
  items: z.array(eventViewSchema),
  total: z.number().int(),
});

export const rsvpResultSchema = z.strictObject({ status: rsvpStatus, totals: eventTotalsSchema });

export const eventParticipantSchema = z.strictObject({
  person: personRefSchema,
  chapterId: id,
  status: rsvpStatus,
  respondedAt: isoDateTime,
});

export const eventAttendanceRowSchema = z.strictObject({
  person: personRefSchema,
  chapterId: id,
  rsvp: rsvpStatus.nullable(),
  record: z
    .strictObject({
      id: z.string(),
      eventId: id,
      userId: id,
      status: z.enum(['present', 'absent', 'excused']),
      recordedBy: id,
      recordedAt: isoDateTime,
    })
    .nullable(),
});

/** `obligatory_day_events(p_year)`: `{ items }` of the app's `ObligatoryDayEvent` (the adapter unwraps it). */
export const obligatoryDayEventSchema = z.strictObject({
  eventId: id,
  chapterId: id.nullable(),
  scope: z.enum(['national', 'chapter']),
  day: obligatoryDay,
  title: localized,
  startsAt: isoDateTime,
  endsAt: isoDateTime,
});
export const obligatoryDayEventListSchema = z.strictObject({
  items: z.array(obligatoryDayEventSchema),
});
