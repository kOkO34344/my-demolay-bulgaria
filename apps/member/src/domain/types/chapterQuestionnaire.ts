import type { MemberType } from './access';
import type { Chapter } from './chapters';
import type { ID, ISODate, ISODateTime, LocalizedText } from './common';

/**
 * Beta chapter questionnaire (owner decision 2026-12-24): during the beta every signed-in person who
 * belongs to a chapter (обител) may say what the app is missing for it. Every question is optional.
 * Several people of one chapter answer; the system administrator compares the answers and applies
 * what is right through the audited chapter update. A person reads and edits only their own answer.
 */

export const MEETING_DAYS = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
] as const;
export type MeetingDay = (typeof MEETING_DAYS)[number];

/** Longest answers (the database limits). */
export const QUESTIONNAIRE_LIMITS = {
  meetingPlace: 200,
  meetingAddress: 300,
  description: 1000,
  contactEmail: 254,
  eventTitle: 160,
  eventPlace: 200,
  eventsNote: 1000,
  generalNote: 2000,
  plannedEvents: 10,
  wrongEvents: 20,
  /** The year DeMolay began (1919); a chapter cannot be older. */
  firstYear: 1919,
} as const;

export interface PlannedEventAnswer {
  date: ISODate | null;
  title: string;
  place: string | null;
}

/** What one person answered; an unanswered question is null (or an empty list). */
export interface QuestionnaireAnswers {
  meetingDay: MeetingDay | null;
  /** "HH:MM", 24 hours. */
  meetingTime: string | null;
  meetingPlace: string | null;
  meetingAddress: string | null;
  description: string | null;
  foundedYear: number | null;
  /** The chapter's own contact address, never a personal phone number. */
  contactEmail: string | null;
  plannedEvents: PlannedEventAnswer[];
  /** Upcoming events of the chapter the person marked as wrong or incomplete. */
  wrongEventIds: ID[];
  eventsNote: string | null;
  generalNote: string | null;
  /** "May we contact you about your answers?" null = not answered. */
  mayContact: boolean | null;
  updatedAt: ISODateTime;
}

/** What the form sends (the server stamps `updatedAt`). */
export type QuestionnaireInput = Omit<QuestionnaireAnswers, 'updatedAt'>;

export interface QuestionnaireEvent {
  id: ID;
  title: LocalizedText;
  startsAt: ISODateTime;
}

/** What the app already knows about the person's chapter (used to prefill the form). */
export interface QuestionnaireChapter {
  name: LocalizedText;
  /** The meeting schedule is free text in the app, so it is shown as a hint only. */
  schedule: LocalizedText | null;
  venue: LocalizedText | null;
  address: LocalizedText | null;
  description: LocalizedText;
  foundedYear: number | null;
}

/** The signed-in person's questionnaire. */
export interface ChapterQuestionnaire {
  /** The beta switch. When off nobody is asked. */
  enabled: boolean;
  /** null when the person belongs to no chapter. */
  chapterId: ID | null;
  chapter: QuestionnaireChapter | null;
  answered: boolean;
  answers: QuestionnaireAnswers | null;
  upcomingEvents: QuestionnaireEvent[];
}

export interface QuestionnaireOverviewItem {
  chapterId: ID;
  name: LocalizedText;
  answerCount: number;
  lastAnswerAt: ISODateTime | null;
  reviewedAt: ISODateTime | null;
  /** There are answers that were not reviewed yet (none, or newer than the reviewed mark). */
  needsReview: boolean;
}

export interface QuestionnaireOverview {
  enabled: boolean;
  items: QuestionnaireOverviewItem[];
}

export interface QuestionnaireRespondentAnswer {
  respondent: LocalizedText;
  memberType: MemberType;
  answers: QuestionnaireAnswers;
}

/** One chapter's answers for the administrator, next to the chapter as it is now. */
export interface QuestionnaireReview {
  chapterId: ID;
  /** The chapter record (the `chapter` shape of the chapters repository). */
  chapter: Chapter;
  reviewedAt: ISODateTime | null;
  upcomingEvents: QuestionnaireEvent[];
  answers: QuestionnaireRespondentAnswer[];
}
