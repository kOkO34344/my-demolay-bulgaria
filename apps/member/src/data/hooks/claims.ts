import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { repositories } from '@/data/registry';
import { idempotent } from '@/data/requestId';
import type { ID, ISODate } from '@/domain';
import type {
  ChapterOption,
  ClaimConfirmInput,
  ClaimStep,
  EnrichmentAnswers,
  EnrichmentInput,
  MyPersonRecord,
} from '@/domain/types/people';

import { queryKeys } from './queryKeys';
import { invalidateDomains, type QueryOptions } from './utils';

/** The signed-in member's own person record, or null. Key: claims.mine() */
export function useMyPerson(options?: QueryOptions<MyPersonRecord | null>) {
  return useQuery({
    queryKey: queryKeys.claims.mine(),
    queryFn: () => repositories.claims.mine(),
    staleTime: 60_000,
    ...options,
  });
}

/** Confirm the data on file and fill in what is missing. The result replaces the cached record. */
export function useConfirmClaim() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: ClaimConfirmInput) => idempotent(() => repositories.claims.confirm(input)),
    onSuccess: async (record) => {
      client.setQueryData(queryKeys.claims.mine(), record);
      await invalidateDomains(client, ['members', 'audit']);
    },
  });
}

export function useSetClaimStep() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (step: ClaimStep) => repositories.claims.setStep(step),
    onSuccess: () => client.invalidateQueries({ queryKey: queryKeys.claims.mine() }),
  });
}

/** The chapters a person with no chapter may pick (empty when no question is open). Key: claims.chapterOptions() */
export function useChapterOptions(options?: QueryOptions<ChapterOption[]>) {
  return useQuery({
    queryKey: queryKeys.claims.chapterOptions(),
    queryFn: () => repositories.claims.chapterOptions(),
    staleTime: 60_000,
    ...options,
  });
}

/** Picks the chapter of a person who has none. */
export function usePickChapter() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (chapterId: ID) => idempotent(() => repositories.claims.pickChapter(chapterId)),
    // The cached record is refreshed when the wizard stores the next step, so the step does not flash.
    onSuccess: async () => {
      await invalidateDomains(client, ['members', 'chapters', 'audit']);
    },
  });
}

/** Confirms or corrects the birth date of a flagged person. */
export function useConfirmBirthDate() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (birthDate: ISODate) =>
      idempotent(() => repositories.claims.confirmBirthDate(birthDate)),
    onSuccess: async () => {
      await invalidateDomains(client, ['members', 'audit']);
    },
  });
}

/** The member's own enrichment answers, or null. Key: claims.enrichment() */
export function useMyEnrichment(options?: QueryOptions<EnrichmentAnswers | null>) {
  return useQuery({
    queryKey: queryKeys.claims.enrichment(),
    queryFn: () => repositories.claims.enrichment(),
    staleTime: 60_000,
    ...options,
  });
}

export function useSubmitEnrichment() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: EnrichmentInput) => repositories.claims.submitEnrichment(input),
    onSuccess: (answers) => client.setQueryData(queryKeys.claims.enrichment(), answers),
  });
}

export function useSkipEnrichment() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => repositories.claims.skipEnrichment(),
    onSuccess: () => client.invalidateQueries({ queryKey: queryKeys.claims.enrichment() }),
  });
}
