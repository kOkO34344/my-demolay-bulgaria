import { isConflict } from '@/data/errors';
import type { Event, EventInput, EventPrompt, ID, Locale } from '@/domain';

import { NATIONAL_TARGET, toEventInput, type EventFormValues } from './eventForm';

/**
 * Placeholder events (M2i.5): what the home card and `/events/fill` show, and how a refused save is told apart.
 */

/** An upcoming, uncancelled event that still waits for its details. */
export function isPlaceholderPrompt(
  event: Pick<Event, 'needsDetails' | 'status' | 'endsAt'>,
  now: Date,
): boolean {
  return (
    event.needsDetails && event.status !== 'cancelled' && Date.parse(event.endsAt) >= now.getTime()
  );
}

export type PlaceholderConflict = 'alreadyFilled' | 'changedMeanwhile';

/** Which of the two conflicts of a save this is, or null for any other error. */
export function placeholderConflict(error: unknown): PlaceholderConflict | null {
  if (!isConflict(error)) return null;
  if (error.reasonKey === 'eventsOpenDb.errors.alreadyFilled') return 'alreadyFilled';
  if (error.reasonKey === 'eventsOpenDb.errors.changedMeanwhile') return 'changedMeanwhile';
  return null;
}

/** When the placeholder was filled in, from the conflict (the database never says by whom). */
export function filledAtOfConflict(error: unknown): string | null {
  if (!isConflict(error)) return null;
  const value = error.params?.filledAt;
  return typeof value === 'string' ? value : null;
}

/** The prompt's title in the app language, else in the other one, else null. */
export function promptTitle(
  prompt: Pick<EventPrompt, 'titleBg' | 'titleEn'>,
  locale: Locale,
): string | null {
  const own = locale === 'bg' ? prompt.titleBg : prompt.titleEn;
  const other = locale === 'bg' ? prompt.titleEn : prompt.titleBg;
  return own?.trim() ? own : other?.trim() ? other : null;
}

/** The prompt after `currentId` in the list (or the first one that is not `currentId`), null when none is left. */
export function nextPrompt(
  items: readonly EventPrompt[],
  currentId: ID | null,
): EventPrompt | null {
  const rest = items.filter((item) => item.eventId !== currentId);
  if (currentId === null) return rest[0] ?? null;
  const index = items.findIndex((item) => item.eventId === currentId);
  return items.slice(index + 1).find((item) => item.eventId !== currentId) ?? rest[0] ?? null;
}

/**
 * The repository input for completing a placeholder: the form's text, times, place and category. The scope and chapter
 * are the placeholder's own (the database ignores them anyway); capacity, deadline and the rest are not set.
 */
export function toFillInput(values: EventFormValues, event: Pick<Event, 'chapterId'>): EventInput {
  return {
    ...toEventInput({ ...values, target: event.chapterId ?? NATIONAL_TARGET }),
    capacity: null,
    registrationDeadline: null,
    participantVisibility: 'organizers',
    obligatoryDay: null,
  };
}
