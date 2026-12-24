import type {
  ChapterQuestionnaire,
  ID,
  QuestionnaireInput,
  QuestionnaireOverview,
  QuestionnaireReview,
} from '@/domain';

/** The beta chapter questionnaire (owner decision 2026-12-24) and the administrator's review of it. */
export interface ChapterQuestionnaireRepository {
  /** The signed-in person's questionnaire: the switch, their chapter, their answers, its upcoming events. */
  mine(): Promise<ChapterQuestionnaire>;

  /**
   * Saves (or edits) the person's answers; every question is optional. Audited.
   * @throws ValidationError({ field: i18nKey }), ConflictError when the switch is off or the person has no chapter.
   */
  save(input: QuestionnaireInput): Promise<ChapterQuestionnaire>;

  /** Every chapter with its number of answers (system.manage). */
  overview(): Promise<QuestionnaireOverview>;

  /** All answers of one chapter next to the chapter as it is now (system.manage). */
  review(chapterId: ID): Promise<QuestionnaireReview>;

  /** Marks the chapter reviewed (or removes the mark). Audited, system.manage. */
  markReviewed(
    chapterId: ID,
    reviewed: boolean,
  ): Promise<{ chapterId: ID; reviewedAt: string | null }>;

  /** Switches the questionnaire on or off for everybody. Audited, system.manage. */
  setEnabled(enabled: boolean): Promise<{ enabled: boolean }>;
}
