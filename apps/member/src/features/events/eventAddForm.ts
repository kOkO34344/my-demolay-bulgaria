import type { FieldErrors } from 'react-hook-form';

import { errorMessageKey, isConflict } from '@/data/errors';
import type { EventInput, ID } from '@/domain';
import { DB_LIMITS } from '@/domain/limits';
import { toSofiaDateKey } from '@/i18n/format';

import { emptyEventForm, toEventInput, validateEventForm, type EventFormValues } from './eventForm';

/**
 * The short form a member uses to add an event to the own chapter's calendar (M2i.5). It reuses the event editor's
 * values, validation and input builder and narrows them: the chapter is fixed to the member's own, there is no image,
 * capacity, deadline, scope, obligatory day or participant-list choice, and one language is enough.
 */

const DAY_MS = 24 * 3600 * 1000;

/** The first and last day (Europe/Sofia, `YYYY-MM-DD`) a member-added event may start on. */
export function addEventWindow(now: Date): { min: string; max: string } {
  return {
    min: toSofiaDateKey(new Date(now.getTime() - DB_LIMITS.EVENT_ADD_MAX_DAYS_BACK * DAY_MS)),
    max: toSofiaDateKey(new Date(now.getTime() + DB_LIMITS.EVENT_ADD_MAX_DAYS_AHEAD * DAY_MS)),
  };
}

/** A blank form for the member's own chapter: the participant list stays with the organizers. */
export function emptyAddForm(chapterId: ID): EventFormValues {
  return { ...emptyEventForm(chapterId), participantVisibility: 'organizers' };
}

/** `validateEventForm` (a title in one language, dates, https link) plus the date window of the database. */
export function validateAddForm(
  values: EventFormValues,
  now: Date,
  options: { window?: boolean } = {},
): Record<string, string> {
  const errors = validateEventForm(values, false);
  if (options.window !== false && values.startDate && !errors.startDate) {
    const { min, max } = addEventWindow(now);
    if (values.startDate < min || values.startDate > max) {
      errors.startDate = 'eventsOpenDb.errors.dateWindow';
    }
  }
  return errors;
}

/** The repository input of a member-added event: a chapter event of the own chapter and nothing else set. */
export function toAddInput(values: EventFormValues, chapterId: ID): EventInput {
  return {
    ...toEventInput({ ...values, target: chapterId }),
    scope: 'chapter',
    chapterId,
    capacity: null,
    registrationDeadline: null,
    participantVisibility: 'organizers',
    obligatoryDay: null,
  };
}

/**
 * The text key for a failed save. The hourly limit of the database is the shared "rate limited" conflict, which speaks of
 * sign-in attempts; here it says what to do about events.
 */
export function addErrorMessageKey(error: unknown): {
  key: string;
  params: Record<string, string | number>;
} {
  if (isConflict(error) && error.reasonKey === 'accounts.errors.rateLimited') {
    return { key: 'eventsOpen.errors.hourLimit', params: { count: DB_LIMITS.EVENT_ADD_PER_HOUR } };
  }
  return errorMessageKey(error);
}

/** `{ 'a.b': 'msg' }` as the nested error object a form resolver returns. */
export function nestErrors(flat: Record<string, string>): FieldErrors<EventFormValues> {
  const root: Record<string, unknown> = {};
  for (const [path, message] of Object.entries(flat)) {
    const parts = path.split('.');
    let node = root;
    parts.forEach((part, index) => {
      if (index === parts.length - 1) node[part] = { type: 'validation', message };
      else node = (node[part] ??= {}) as Record<string, unknown>;
    });
  }
  return root;
}
