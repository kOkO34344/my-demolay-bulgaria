import {
  MEETING_DAYS,
  QUESTIONNAIRE_LIMITS,
  type Chapter,
  type ChapterInput,
  type LocalizedText,
  type MeetingDay,
  type QuestionnaireAnswers,
  type QuestionnaireInput,
} from '@/domain';

/**
 * Rules of the beta chapter questionnaire, shared by the mock backend (which enforces them like the
 * database does) and the screens (which show the same errors before the server says no).
 */

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/;
const TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

/** The text trimmed, or null when it is empty. */
export function cleanText(value: string | null | undefined): string | null {
  const text = (value ?? '').trim();
  return text === '' ? null : text;
}

function tooLong(max: number): string {
  return `validation.tooLong|{"count":${max}}`;
}

function isRealDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** An empty input: nothing answered. */
export function emptyQuestionnaireInput(): QuestionnaireInput {
  return {
    meetingDay: null,
    meetingTime: null,
    meetingPlace: null,
    meetingAddress: null,
    description: null,
    foundedYear: null,
    contactEmail: null,
    plannedEvents: [],
    wrongEventIds: [],
    eventsNote: null,
    generalNote: null,
    mayContact: null,
  };
}

/**
 * The cleaned input (trimmed texts, empty rows dropped, event ids once) and the field errors, as the
 * database RPC returns them: the first error wins per field, a message is an i18n key (with params
 * after `|`). `eventIds` are the chapter's events a person may pick; `thisYear` bounds the year.
 */
export function checkQuestionnaireInput(
  input: QuestionnaireInput,
  options: { eventIds: readonly string[]; thisYear: number },
): { value: QuestionnaireInput; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const limits = QUESTIONNAIRE_LIMITS;
  const text = (field: keyof QuestionnaireInput, max: number): string | null => {
    const value = cleanText(input[field] as string | null);
    if (value !== null && value.length > max) errors[field] = tooLong(max);
    return value;
  };

  const meetingDay = input.meetingDay;
  if (meetingDay !== null && !MEETING_DAYS.includes(meetingDay))
    errors.meetingDay = 'validation.invalid';
  const meetingTime = cleanText(input.meetingTime);
  if (meetingTime !== null && !TIME.test(meetingTime))
    errors.meetingTime = 'validation.invalidFormat';
  const meetingPlace = text('meetingPlace', limits.meetingPlace);
  const meetingAddress = text('meetingAddress', limits.meetingAddress);
  const description = text('description', limits.description);
  const contactEmail = text('contactEmail', limits.contactEmail);
  if (contactEmail !== null && !errors.contactEmail && !EMAIL.test(contactEmail)) {
    errors.contactEmail = 'validation.invalidEmail';
  }
  const eventsNote = text('eventsNote', limits.eventsNote);
  const generalNote = text('generalNote', limits.generalNote);
  const foundedYear = input.foundedYear;
  if (
    foundedYear !== null &&
    (!Number.isInteger(foundedYear) ||
      foundedYear < limits.firstYear ||
      foundedYear > options.thisYear)
  ) {
    errors.foundedYear = 'validation.invalid';
  }

  const plannedEvents: QuestionnaireInput['plannedEvents'] = [];
  if (input.plannedEvents.length > limits.plannedEvents) {
    errors.plannedEvents = 'validation.invalid';
  } else {
    for (const row of input.plannedEvents) {
      const title = cleanText(row.title);
      const place = cleanText(row.place);
      const date = cleanText(row.date);
      if (title === null && place === null && date === null) continue;
      if (title !== null && title.length > limits.eventTitle)
        errors.plannedEvents ??= tooLong(limits.eventTitle);
      if (place !== null && place.length > limits.eventPlace)
        errors.plannedEvents ??= tooLong(limits.eventPlace);
      if (date !== null && !isRealDate(date)) errors.plannedEvents ??= 'validation.invalidDate';
      if (title === null) errors.plannedEvents ??= 'validation.required';
      plannedEvents.push({ date, title: title ?? '', place });
    }
  }

  const wrongEventIds = [...new Set(input.wrongEventIds)];
  if (
    input.wrongEventIds.length > limits.wrongEvents ||
    wrongEventIds.some((id) => !options.eventIds.includes(id))
  ) {
    errors.wrongEventIds = 'validation.invalid';
  }

  return {
    value: {
      meetingDay,
      meetingTime,
      meetingPlace,
      meetingAddress,
      description,
      foundedYear,
      contactEmail,
      plannedEvents,
      wrongEventIds,
      eventsNote,
      generalNote,
      mayContact: input.mayContact,
    },
    errors,
  };
}

/** The names of the questions that were answered (what the audit entry keeps; never the text). */
export function answeredFields(input: QuestionnaireInput): string[] {
  return Object.entries(input)
    .filter(([, value]) =>
      Array.isArray(value) ? value.length > 0 : value !== null && value !== undefined,
    )
    .map(([key]) => key)
    .sort();
}

/** What the form was prefilled from; answers already given win. */
export function prefillQuestionnaire(
  answers: QuestionnaireAnswers | null,
  chapter: {
    venue: LocalizedText | null;
    address: LocalizedText | null;
    description: LocalizedText;
    foundedYear: number | null;
  } | null,
  locale: 'bg' | 'en',
): QuestionnaireInput {
  if (answers) {
    const { updatedAt: _updatedAt, ...rest } = answers;
    return rest;
  }
  const pick = (value: LocalizedText | null | undefined): string | null =>
    cleanText(value?.[locale]) ?? cleanText(value?.[locale === 'bg' ? 'en' : 'bg']);
  return {
    ...emptyQuestionnaireInput(),
    meetingPlace: pick(chapter?.venue),
    meetingAddress: pick(chapter?.address),
    description: pick(chapter?.description),
    foundedYear: chapter?.foundedYear ?? null,
  };
}

const DAY_BG: Record<MeetingDay, string> = {
  monday: 'Всеки понеделник',
  tuesday: 'Всеки вторник',
  wednesday: 'Всяка сряда',
  thursday: 'Всеки четвъртък',
  friday: 'Всеки петък',
  saturday: 'Всяка събота',
  sunday: 'Всяка неделя',
};
const DAY_EN: Record<MeetingDay, string> = {
  monday: 'Every Monday',
  tuesday: 'Every Tuesday',
  wednesday: 'Every Wednesday',
  thursday: 'Every Thursday',
  friday: 'Every Friday',
  saturday: 'Every Saturday',
  sunday: 'Every Sunday',
};

/** The chapter's schedule text for an answered day and time, in both languages. */
export function scheduleText(day: MeetingDay, time: string | null): LocalizedText {
  return {
    bg: time ? `${DAY_BG[day]}, ${time} ч.` : DAY_BG[day],
    en: time ? `${DAY_EN[day]}, ${time}` : DAY_EN[day],
  };
}

/** The chapter data an answer can be applied to (the contact email has no chapter field). */
export const APPLICABLE_FIELDS = [
  'schedule',
  'venue',
  'address',
  'description',
  'foundedYear',
] as const;
export type ApplicableField = (typeof APPLICABLE_FIELDS)[number];

/** Prose is written in the Bulgarian field; the English one is only filled when it is empty. */
function withText(current: LocalizedText, value: string): LocalizedText {
  return { bg: value, en: current.en.trim() === '' ? value : current.en };
}

/** A place and an address are names, the same in both languages, so both fields get the answer. */
function withPlace(value: string): LocalizedText {
  return { bg: value, en: value };
}

/**
 * The whole chapter record with one chosen answer copied in (the update replaces the record, so
 * everything else is sent unchanged). The founding year is written as 1 January of that year; a place
 * or address goes into both languages, a description into Bulgarian (English only when it is empty).
 */
export function applyAnswerToChapter(
  chapter: Chapter,
  field: ApplicableField,
  answers: Pick<
    QuestionnaireAnswers,
    'meetingDay' | 'meetingTime' | 'meetingPlace' | 'meetingAddress' | 'description' | 'foundedYear'
  >,
  toInput: (chapter: Chapter) => ChapterInput,
): ChapterInput | null {
  const input = toInput(chapter);
  const meeting = input.meeting;
  switch (field) {
    case 'schedule':
      if (!answers.meetingDay) return null;
      return {
        ...input,
        meeting: { ...meeting, schedule: scheduleText(answers.meetingDay, answers.meetingTime) },
      };
    case 'venue':
      if (!answers.meetingPlace) return null;
      return {
        ...input,
        meeting: { ...meeting, venue: withPlace(answers.meetingPlace) },
      };
    case 'address':
      if (!answers.meetingAddress) return null;
      return {
        ...input,
        meeting: { ...meeting, address: withPlace(answers.meetingAddress) },
      };
    case 'description':
      if (!answers.description) return null;
      return { ...input, description: withText(input.description, answers.description) };
    case 'foundedYear':
      if (!answers.foundedYear) return null;
      return { ...input, foundedAt: `${answers.foundedYear}-01-01` };
  }
}
