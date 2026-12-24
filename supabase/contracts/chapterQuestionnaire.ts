import { z } from 'zod';

import { chapterSchema } from './foundation';

/**
 * Chapter questionnaire contracts (beta): the zod schemas the shape check and the adapter parse the
 * chapter_questionnaire_* RPCs with. Every answer is optional, so every text is `string | null`.
 */

const localized = z.strictObject({ en: z.string(), bg: z.string() });
const iso = z.string();

export const questionnaireAnswersSchema = z.strictObject({
  meetingDay: z
    .enum(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'])
    .nullable(),
  meetingTime: z.string().nullable(),
  meetingPlace: z.string().nullable(),
  meetingAddress: z.string().nullable(),
  description: z.string().nullable(),
  foundedYear: z.number().int().nullable(),
  contactEmail: z.string().nullable(),
  plannedEvents: z.array(
    z.strictObject({
      date: z.string().nullable(),
      title: z.string(),
      place: z.string().nullable(),
    }),
  ),
  wrongEventIds: z.array(z.uuid()),
  eventsNote: z.string().nullable(),
  generalNote: z.string().nullable(),
  mayContact: z.boolean().nullable(),
  updatedAt: iso,
});

const upcomingEventSchema = z.strictObject({ id: z.uuid(), title: localized, startsAt: iso });

export const chapterQuestionnaireMineSchema = z.strictObject({
  enabled: z.boolean(),
  chapterId: z.uuid().nullable(),
  chapter: z
    .strictObject({
      name: localized,
      schedule: localized.nullable(),
      venue: localized.nullable(),
      address: localized.nullable(),
      description: localized,
      foundedYear: z.number().int().nullable(),
    })
    .nullable(),
  answered: z.boolean(),
  answers: questionnaireAnswersSchema.nullable(),
  upcomingEvents: z.array(upcomingEventSchema),
});

export const chapterQuestionnaireOverviewSchema = z.strictObject({
  enabled: z.boolean(),
  items: z.array(
    z.strictObject({
      chapterId: z.uuid(),
      name: localized,
      answerCount: z.number().int(),
      lastAnswerAt: iso.nullable(),
      reviewedAt: iso.nullable(),
      needsReview: z.boolean(),
    }),
  ),
});

export const chapterQuestionnaireReviewSchema = z.strictObject({
  chapterId: z.uuid(),
  chapter: chapterSchema,
  reviewedAt: iso.nullable(),
  upcomingEvents: z.array(upcomingEventSchema),
  answers: z.array(
    z.strictObject({
      respondent: localized,
      memberType: z.enum(['active', 'senior', 'advisor', 'parent']),
      answers: questionnaireAnswersSchema,
    }),
  ),
});

export const chapterQuestionnaireReviewedSchema = z.strictObject({
  chapterId: z.uuid(),
  reviewedAt: iso.nullable(),
});

export const chapterQuestionnaireEnabledSchema = z.strictObject({ enabled: z.boolean() });
