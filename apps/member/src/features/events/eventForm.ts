import type { ScopeOptions } from '@/auth/policy';
import type {
  EventCategory,
  EventInput,
  EventTranslation,
  EventView,
  ID,
  Locale,
  ObligatoryDayId,
  ParticipantVisibility,
} from '@/domain';
import { eventInputSchema, eventReadyIssues } from '@/domain/schemas';
import { isoToSofiaWallTime, sofiaWallTimeToIso } from '@/i18n/format';

/**
 * Form model of the event editor. Dates and times are separate strings (native date and time
 * inputs, read as Europe/Sofia wall time), both languages are always present as strings, and the
 * scope is one choice ("national" or a chapter id). `toEventInput` turns it into the repository
 * input; `eventToForm` is its inverse.
 */

export const NATIONAL_TARGET = 'national';

export interface EventFormValues {
  translations: Record<Locale, EventTranslation>;
  /** `national` or a chapter id. */
  target: string;
  category: EventCategory;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  deadlineDate: string;
  deadlineTime: string;
  capacityMode: 'none' | 'limit';
  capacity: string;
  participantVisibility: ParticipantVisibility;
  /** An obligatory day id, or `none`. */
  obligatoryDay: string;
  online: boolean;
  locationName: Record<Locale, string>;
  locationAddress: Record<Locale, string>;
  url: string;
  /** The picked image (data URL), or null. Saved through `setImage` after the event exists. */
  image: string | null;
}

export const NO_OBLIGATORY_DAY = 'none';

const emptyTranslation = (): EventTranslation => ({ title: '', summary: '', description: '' });

/** The narrowest allowed target: the member's own chapter, else the first allowed chapter, else national. */
export function defaultScope(options: ScopeOptions, preferredChapterId?: ID | null): string {
  if (preferredChapterId && options.chapterIds.includes(preferredChapterId)) {
    return preferredChapterId;
  }
  return options.chapterIds[0] ?? NATIONAL_TARGET;
}

export function emptyEventForm(target: string): EventFormValues {
  return {
    translations: { en: emptyTranslation(), bg: emptyTranslation() },
    target,
    category: 'meeting',
    startDate: '',
    startTime: '',
    endDate: '',
    endTime: '',
    deadlineDate: '',
    deadlineTime: '',
    capacityMode: 'none',
    capacity: '',
    // The product owner's answer: new events show who replied to every member.
    participantVisibility: 'members',
    obligatoryDay: NO_OBLIGATORY_DAY,
    online: false,
    locationName: { en: '', bg: '' },
    locationAddress: { en: '', bg: '' },
    url: '',
    image: null,
  };
}

export function eventToForm(event: EventView): EventFormValues {
  const start = isoToSofiaWallTime(event.startsAt);
  const end = isoToSofiaWallTime(event.endsAt);
  const deadline = event.registrationDeadline
    ? isoToSofiaWallTime(event.registrationDeadline)
    : null;
  const translation = (locale: Locale): EventTranslation => ({
    ...emptyTranslation(),
    ...event.translations[locale],
  });
  return {
    translations: { en: translation('en'), bg: translation('bg') },
    target: event.scope === 'national' || !event.chapterId ? NATIONAL_TARGET : event.chapterId,
    category: event.category,
    startDate: start.date,
    startTime: start.time,
    endDate: end.date,
    endTime: end.time,
    deadlineDate: deadline?.date ?? '',
    deadlineTime: deadline?.time ?? '',
    capacityMode: event.capacity === null ? 'none' : 'limit',
    capacity: event.capacity === null ? '' : String(event.capacity),
    participantVisibility: event.participantVisibility,
    obligatoryDay: event.obligatoryDay ?? NO_OBLIGATORY_DAY,
    online: event.location.online,
    locationName: { ...event.location.name },
    locationAddress: { ...event.location.address },
    url: event.location.url ?? '',
    image: event.imageUrl,
  };
}

/** An instant from a wall-time pair, or '' while a part is missing (the schema reports it). */
function instant(date: string, time: string): string {
  return date ? sofiaWallTimeToIso(date, time || '00:00') : '';
}

/** Adds `hours` to a Sofia wall time and returns the new wall time. */
export function addHoursToWallTime(
  date: string,
  time: string,
  hours: number,
): { date: string; time: string } {
  const moved = new Date(Date.parse(sofiaWallTimeToIso(date, time)) + hours * 3_600_000);
  return isoToSofiaWallTime(moved);
}

/** The repository input for the form values (empty languages dropped). */
export function toEventInput(values: EventFormValues): EventInput {
  const translations: EventInput['translations'] = {};
  for (const locale of ['en', 'bg'] as const) {
    const value = values.translations[locale];
    if (value.title.trim() || value.summary.trim() || value.description.trim()) {
      translations[locale] = {
        title: value.title.trim(),
        summary: value.summary.trim(),
        description: value.description.trim(),
      };
    }
  }
  const national = values.target === NATIONAL_TARGET;
  const url = values.url.trim();
  const capacity =
    values.capacityMode === 'none'
      ? null
      : values.capacity.trim() === ''
        ? Number.NaN
        : Number(values.capacity);
  return {
    translations,
    scope: national ? 'national' : 'chapter',
    chapterId: national ? null : values.target,
    category: values.category,
    startsAt: instant(values.startDate, values.startTime),
    endsAt: instant(values.endDate, values.endTime),
    location: {
      name: { en: values.locationName.en.trim(), bg: values.locationName.bg.trim() },
      address: { en: values.locationAddress.en.trim(), bg: values.locationAddress.bg.trim() },
      online: values.online,
      url: values.online && url ? url : null,
    },
    capacity,
    registrationDeadline: values.deadlineDate
      ? instant(values.deadlineDate, values.deadlineTime)
      : null,
    participantVisibility: values.participantVisibility,
    obligatoryDay:
      values.obligatoryDay === NO_OBLIGATORY_DAY ? null : (values.obligatoryDay as ObligatoryDayId),
  };
}

/**
 * True when the change would notify going and maybe participants: start, end, deadline, location
 * name, address, online, url, scope or chapter.
 */
export function materialChange(before: EventInput, after: EventInput): boolean {
  return (
    before.startsAt !== after.startsAt ||
    before.endsAt !== after.endsAt ||
    before.registrationDeadline !== after.registrationDeadline ||
    before.location.name.en !== after.location.name.en ||
    before.location.name.bg !== after.location.name.bg ||
    before.location.address.en !== after.location.address.en ||
    before.location.address.bg !== after.location.address.bg ||
    before.location.online !== after.location.online ||
    (before.location.url ?? null) !== (after.location.url ?? null) ||
    before.scope !== after.scope ||
    before.chapterId !== after.chapterId
  );
}

/** Schema and repository paths that live under another name in the form. */
const FORM_PATHS: Array<[RegExp, string]> = [
  [/^startsAt$/, 'startDate'],
  [/^endsAt$/, 'endDate'],
  [/^registrationDeadline$/, 'deadlineDate'],
  [/^(scope|chapterId)$/, 'target'],
  [/^location\.url$/, 'url'],
  [/^location\.name\.(en|bg)$/, 'locationName.$1'],
  [/^location\.address\.(en|bg)$/, 'locationAddress.$1'],
  [/^location$/, 'url'],
];

export function formPath(path: string): string {
  for (const [pattern, replacement] of FORM_PATHS) {
    if (pattern.test(path)) return path.replace(pattern, replacement);
  }
  return path;
}

/** Locale of the language tab a form path belongs to, if any. */
export function localeOfPath(path: string): Locale | null {
  const match = /^(?:translations|locationName|locationAddress)\.(en|bg)(?:\.|$)/.exec(path);
  return match ? (match[1] as Locale) : null;
}

/**
 * Field errors (form path → message key) for the values. `ready` adds the checks that block
 * publishing: both languages complete and a location name in both unless the event is online.
 */
export function validateEventForm(values: EventFormValues, ready: boolean): Record<string, string> {
  const errors: Record<string, string> = {};
  const add = (path: string, message: string) => {
    errors[path] ??= message;
  };
  if (!values.startDate) add('startDate', 'validation.required');
  if (!values.startTime) add('startTime', 'validation.required');
  if (!values.endDate) add('endDate', 'validation.required');
  if (!values.endTime) add('endTime', 'validation.required');
  if (values.deadlineDate && !values.deadlineTime) add('deadlineTime', 'validation.required');
  const input = toEventInput(values);
  const parsed = eventInputSchema.safeParse(input);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const message = typeof issue.message === 'string' ? issue.message : 'validation.invalid';
      add(formPath(issue.path.join('.')), message);
    }
  }
  if (ready) {
    for (const [path, message] of Object.entries(eventReadyIssues(input as never))) {
      add(formPath(path), message);
    }
  }
  return errors;
}

/** The first path of an error map in document order (language tabs first, then the rest). */
export function firstErrorPath(errors: Record<string, string>): string | undefined {
  const order = [
    'translations.',
    'locationName.',
    'locationAddress.',
    'target',
    'category',
    'startDate',
    'startTime',
    'endDate',
    'endTime',
    'deadlineDate',
    'deadlineTime',
    'capacity',
    'obligatoryDay',
    'url',
  ];
  const paths = Object.keys(errors);
  for (const prefix of order) {
    const hit = paths.find((path) => path.startsWith(prefix));
    if (hit) return hit;
  }
  return paths[0];
}
