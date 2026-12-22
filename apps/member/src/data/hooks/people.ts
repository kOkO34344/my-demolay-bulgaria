import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { repositories } from '@/data/registry';
import { idempotent } from '@/data/requestId';
import type { ID, PageQuery, Paginated } from '@/domain';
import type {
  ChapterPerson,
  EnrichmentView,
  PersonDetail,
  PersonQuery,
  PersonRestricted,
  PersonSummary,
  PersonUpdateInput,
  WaveNumber,
} from '@/domain/types/people';

import { queryKeys } from './queryKeys';
import { invalidateDomains, type QueryOptions } from './utils';

/** The people list (`person.read`): no contact or restricted data. Key: people.list(query) */
export function usePeople(query: PersonQuery, options?: QueryOptions<Paginated<PersonSummary>>) {
  return useQuery({
    queryKey: queryKeys.people.list(query),
    queryFn: () => repositories.people.list(query),
    placeholderData: (previous) => previous,
    ...options,
  });
}

/**
 * The core record. Every read is audited (`person.viewed`), so it stays fresh for a minute and
 * never refetches on focus: an open drawer must not write an entry per refocus. Key: people.detail(id)
 */
export function usePerson(id: ID | null | undefined, options?: QueryOptions<PersonDetail>) {
  return useQuery({
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    retry: false,
    ...options,
    queryKey: queryKeys.people.detail(id ?? ''),
    queryFn: () => repositories.people.get(id ?? ''),
    enabled: !!id && (options?.enabled ?? true),
  });
}

/**
 * The restricted record, loaded only on an explicit press (`enabled` false until then): each read
 * is audited, so it is never refetched in the background. Key: people.restricted(id)
 */
export function usePersonRestricted(
  id: ID | null | undefined,
  options?: QueryOptions<PersonRestricted>,
) {
  return useQuery({
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    retry: false,
    ...options,
    queryKey: queryKeys.people.restricted(id ?? ''),
    queryFn: () => repositories.people.getRestricted(id ?? ''),
    enabled: !!id && (options?.enabled ?? false),
  });
}

/** Enrichment answers (`person.restricted.read`), audited once per read. Key: people.enrichment(query) */
export function useEnrichmentList(
  query: PageQuery,
  options?: QueryOptions<Paginated<EnrichmentView>>,
) {
  return useQuery({
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    ...options,
    queryKey: queryKeys.people.enrichment(query),
    queryFn: () => repositories.people.listEnrichment(query),
  });
}

/** The people of one chapter as its leaders see them. Key: people.chapter(chapterId, query) */
export function useChapterPeople(
  chapterId: ID | null | undefined,
  query: PageQuery,
  options?: QueryOptions<Paginated<ChapterPerson>>,
) {
  return useQuery({
    refetchOnWindowFocus: false,
    ...options,
    queryKey: queryKeys.people.chapter(chapterId ?? '', query),
    queryFn: () => repositories.people.listChapter(chapterId ?? '', query),
    enabled: !!chapterId && (options?.enabled ?? true),
  });
}

/**
 * Edit a person record. The result is written to the detail cache; only the lists are refreshed
 * (refetching the detail would write another `person.viewed` entry).
 */
export function useUpdatePerson() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (variables: { id: ID; input: PersonUpdateInput }) =>
      idempotent(() => repositories.people.update(variables.id, variables.input)),
    onSuccess: async (person) => {
      client.setQueryData(queryKeys.people.detail(person.id), person);
      await Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.people.lists() }),
        invalidateDomains(client, ['audit']),
      ]);
    },
  });
}

/** Assign (or clear) the wave of up to 200 people. */
export function useSetPersonWave() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (variables: { ids: ID[]; wave: WaveNumber | null }) =>
      idempotent(() => repositories.people.setWave(variables.ids, variables.wave)),
    onSuccess: () => invalidateDomains(client, ['people', 'waves', 'audit']),
  });
}
