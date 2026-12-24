import type {
  AttendanceEntry,
  AttendanceInput,
  CalendarExport,
  EventCreateInput,
  EventImageInput,
  EventInput,
  EventListQuery,
  EventNote,
  EventPromptList,
  EventView,
  ID,
  Participant,
  ObligatoryDayEvent,
  ParticipantTotals,
  ParticipantVisibility,
  RSVP,
  RsvpStatus,
} from '@/domain';

/** Events, RSVPs, attendance and organizer notes. */
export interface EventRepository {
  /** GET /api/v1/events?when=upcoming|past&scope=&chapter_id=&search=&category=&month=&include_unpublished= */
  list(query?: EventListQuery): Promise<EventView[]>;

  /** GET /api/v1/events/{event_id} — @throws NotFoundError when not visible */
  get(eventId: ID): Promise<EventView>;

  /**
   * POST /api/v1/events — draft, or published when `publish` and allowed (RPC `create_event`).
   * Check order: validation, `event.create` on the target (403), then with `publish` also
   * `event.approve` on the target (403 `permission_denied`, nothing written). No image: it is set
   * with `setImage` once the event exists.
   */
  create(input: EventCreateInput): Promise<EventView>;

  /**
   * PUT /api/v1/events/{event_id} (RPC `update_event`). Also open to the creator of a member-added
   * event (M2i), who cannot move it or change who sees the participant list. Check order: unreadable 404, permission
   * 403, wrong state 409 `eventsDb.errors.invalidTransition` (cancelled), validation 422, moving
   * an event that has notes or attendance 409 `eventsDb.errors.moveBlocked`. Notifies going and
   * maybe repliers only on a material change. `obligatoryDay` omitted keeps the stored value.
   */
  update(eventId: ID, input: EventInput): Promise<EventView>;

  /**
   * RPC `add_event` (M2i): a member adds an event to the own chapter's calendar, published at once with no approval.
   * Check order: validation (a title in one language is enough), `event.add` in the chapter (403, nothing else is
   * allowed: no national event, no other chapter), the date window (422 `eventsOpenDb.errors.dateWindow`), the limits
   * (the hourly one is 409 `accounts.errors.rateLimited`, then `eventsOpenDb.errors.dailyLimit` and `chapterFull`).
   * No image, the participant list stays with the organizers; the chapter's Master Councillor, Chairman and Secretary
   * are told (ids only, never the creator). The creator's name is visible only to the creator and the managers.
   */
  addEvent(input: EventInput): Promise<EventView>;

  /**
   * RPC `fill_event_details` (M2i): an officer completes a placeholder. 403 without `event.details.fill`; 409
   * `eventsOpenDb.errors.alreadyFilled` (params `{ filledAt }`, never a person) when it was filled already; 409
   * `eventsOpenDb.errors.changedMeanwhile` when `expectedRevision` is stale. The first save wins; nobody is notified.
   */
  fillEventDetails(eventId: ID, input: EventInput, expectedRevision: number): Promise<EventView>;

  /** RPC `dismiss_event_placeholder` (M2i): "this event does not exist"; cancels it with a reason, same conflicts. */
  dismissPlaceholder(eventId: ID, reason: string, expectedRevision: number): Promise<EventView>;

  /** RPC `my_event_prompts` (M2i): the placeholders the caller may fill in (empty for everyone else, never an error). */
  myEventPrompts(): Promise<EventPromptList>;

  /** POST /api/v1/events/{event_id}/publish — draft → published; 409 invalidTransition otherwise. */
  publish(eventId: ID): Promise<EventView>;

  /** POST /api/v1/events/{event_id}/cancel — published → cancelled (notifies RSVPs) */
  cancel(eventId: ID, reason: string): Promise<EventView>;

  /**
   * Sets or removes (`null`) the decorative image (RPC `set_event_image`). 403 without
   * `event.update`, 409 for a cancelled event; audited as `event.updated` with `fields: image`.
   */
  setImage(eventId: ID, image: EventImageInput | null): Promise<EventView>;

  /**
   * Published, not cancelled, tagged events the caller can read whose start falls in calendar
   * year `year` (Europe/Sofia), earliest first (RPC `obligatory_day_events`). A read: no audit.
   * @throws ValidationError({ year }) outside 2000 to 2100
   */
  obligatoryDayEvents(year: number): Promise<ObligatoryDayEvent[]>;

  /** PATCH /api/v1/events/{event_id} { participant_visibility } */
  setParticipantVisibility(eventId: ID, visibility: ParticipantVisibility): Promise<EventView>;

  /** PATCH /api/v1/events/{event_id} { capacity } — null = unlimited. @throws ValidationError below current going count */
  setCapacity(eventId: ID, capacity: number | null): Promise<EventView>;

  /**
   * PUT /api/v1/events/{event_id}/rsvp { status } — for the subject only.
   * @throws ConflictError('events.errors.full' | 'events.errors.deadlinePassed' …) per domain rules.
   */
  rsvp(eventId: ID, status: RsvpStatus): Promise<EventView>;

  /** GET /api/v1/events/{event_id}/rsvp — the subject's RSVP or null. */
  myRsvp(eventId: ID): Promise<RSVP | null>;

  /** GET /api/v1/events/{event_id}/participants — @throws ForbiddenError unless canViewParticipants */
  listParticipants(eventId: ID): Promise<Participant[]>;

  /** GET /api/v1/events/{event_id}/participants/totals — visible to anyone who can see the event. */
  participantTotals(eventId: ID): Promise<ParticipantTotals>;

  /** GET /api/v1/events/{event_id}/attendance — @throws ForbiddenError unless attendance.read in scope */
  listAttendance(eventId: ID): Promise<AttendanceEntry[]>;

  /** PUT /api/v1/events/{event_id}/attendance [{ user_id, status }] — bulk upsert (attendance.manage). */
  recordAttendance(eventId: ID, records: AttendanceInput[]): Promise<AttendanceEntry[]>;

  /** POST /api/v1/events/{event_id}/notes — organizer note. */
  addNote(eventId: ID, body: string): Promise<EventNote>;

  /** GET /api/v1/events/{event_id}/calendar.ics — mock .ics text for "Add to calendar". */
  exportCalendar(eventId: ID): Promise<CalendarExport>;
}
