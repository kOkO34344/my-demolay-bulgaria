import {
  chapterQuestionnaireEnabledSchema,
  chapterQuestionnaireMineSchema,
  chapterQuestionnaireOverviewSchema,
  chapterQuestionnaireReviewSchema,
  chapterQuestionnaireReviewedSchema,
} from '@db/contracts/chapterQuestionnaire';

import { NotFoundError } from '@/data/errors';
import type { ChapterQuestionnaireRepository } from '@/data/repositories';

import { isUuid } from '../dto';
import { callRpc, type SupabaseDeps } from '../rpc';

/** A chapter picture is shown only when it is an absolute URL (as in the chapter repository). */
function chapterImage(value: string | null): string | null {
  return value !== null && /^https?:\/\//i.test(value) ? value : null;
}

/**
 * Supabase implementation of `ChapterQuestionnaireRepository`: the `chapter_questionnaire_*` RPCs.
 * The switch, the rules and the audit rows live in SQL; the writes are audited and replay by request id.
 */
export function createSupabaseChapterQuestionnaireRepository(
  deps: SupabaseDeps,
): ChapterQuestionnaireRepository {
  return {
    mine() {
      return callRpc(
        deps,
        'chapter_questionnaire_mine',
        {},
        { contract: chapterQuestionnaireMineSchema },
      );
    },

    save(input) {
      return callRpc(
        deps,
        'chapter_questionnaire_save',
        { p_input: input },
        { audited: true, contract: chapterQuestionnaireMineSchema },
      );
    },

    overview() {
      return callRpc(
        deps,
        'chapter_questionnaire_overview',
        {},
        { contract: chapterQuestionnaireOverviewSchema },
      );
    },

    async review(chapterId) {
      if (!isUuid(chapterId)) throw new NotFoundError('chapter', chapterId);
      const dto = await callRpc(
        deps,
        'chapter_questionnaire_review_get',
        { p_chapter_id: chapterId },
        {
          entity: { type: 'chapter', id: chapterId },
          contract: chapterQuestionnaireReviewSchema,
        },
      );
      return {
        ...dto,
        chapter: { ...dto.chapter, imageUrl: chapterImage(dto.chapter.imageUrl) },
      };
    },

    async markReviewed(chapterId, reviewed) {
      if (!isUuid(chapterId)) throw new NotFoundError('chapter', chapterId);
      return callRpc(
        deps,
        'chapter_questionnaire_mark_reviewed',
        { p_chapter_id: chapterId, p_reviewed: reviewed },
        {
          audited: true,
          entity: { type: 'chapter', id: chapterId },
          contract: chapterQuestionnaireReviewedSchema,
        },
      );
    },

    setEnabled(enabled) {
      return callRpc(
        deps,
        'chapter_questionnaire_set_enabled',
        { p_enabled: enabled },
        { audited: true, contract: chapterQuestionnaireEnabledSchema },
      );
    },
  };
}
