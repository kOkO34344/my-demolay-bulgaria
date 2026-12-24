import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { repositories } from '@/data/registry';
import { idempotent } from '@/data/requestId';
import type {
  ChapterQuestionnaire,
  ID,
  QuestionnaireInput,
  QuestionnaireOverview,
  QuestionnaireReview,
} from '@/domain';

import { queryKeys } from './queryKeys';
import { invalidateDomains, type QueryOptions } from './utils';

/** The signed-in person's chapter questionnaire. Key: chapterQuestionnaire.mine() */
export function useMyChapterQuestionnaire(options?: QueryOptions<ChapterQuestionnaire>) {
  return useQuery({
    queryKey: queryKeys.chapterQuestionnaire.mine(),
    queryFn: () => repositories.chapterQuestionnaire.mine(),
    staleTime: 5 * 60_000,
    ...options,
  });
}

export function useSaveChapterQuestionnaire() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: QuestionnaireInput) =>
      idempotent(() => repositories.chapterQuestionnaire.save(input)),
    onSuccess: (status) => {
      client.setQueryData(queryKeys.chapterQuestionnaire.mine(), status);
      return invalidateDomains(client, ['chapterQuestionnaire', 'audit']);
    },
  });
}

/** Every chapter with its number of answers (system.manage). Key: chapterQuestionnaire.overview() */
export function useQuestionnaireOverview(options?: QueryOptions<QuestionnaireOverview>) {
  return useQuery({
    queryKey: queryKeys.chapterQuestionnaire.overview(),
    queryFn: () => repositories.chapterQuestionnaire.overview(),
    ...options,
  });
}

/** One chapter's answers next to its data (system.manage). Key: chapterQuestionnaire.review(chapterId) */
export function useQuestionnaireReview(
  chapterId: ID | null | undefined,
  options?: QueryOptions<QuestionnaireReview>,
) {
  return useQuery({
    ...options,
    queryKey: queryKeys.chapterQuestionnaire.review(chapterId ?? ''),
    queryFn: () => repositories.chapterQuestionnaire.review(chapterId ?? ''),
    enabled: !!chapterId && (options?.enabled ?? true),
  });
}

export function useMarkQuestionnaireReviewed() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ chapterId, reviewed }: { chapterId: ID; reviewed: boolean }) =>
      idempotent(() => repositories.chapterQuestionnaire.markReviewed(chapterId, reviewed)),
    onSuccess: () => invalidateDomains(client, ['chapterQuestionnaire', 'audit']),
  });
}

export function useSetChapterQuestionnaireEnabled() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (enabled: boolean) =>
      idempotent(() => repositories.chapterQuestionnaire.setEnabled(enabled)),
    onSuccess: () => invalidateDomains(client, ['chapterQuestionnaire', 'audit']),
  });
}
