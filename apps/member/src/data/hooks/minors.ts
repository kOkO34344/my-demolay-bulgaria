import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { repositories } from '@/data/registry';
import { idempotent } from '@/data/requestId';
import type { ID } from '@/domain';
import type { MinorDecisionInput, MinorReviewItem } from '@/domain/types/people';

import { queryKeys } from './queryKeys';
import { invalidateDomains, type QueryOptions } from './utils';

/** Pending minors with their parents (`account.verify` over both chapters). Key: minors.list() */
export function useMinorReviews(options?: QueryOptions<MinorReviewItem[]>) {
  return useQuery({
    queryKey: queryKeys.minors.list(),
    queryFn: () => repositories.minors.list(),
    refetchOnWindowFocus: false,
    ...options,
  });
}

const AFFECTED = ['minors', 'verifications', 'members', 'notifications', 'audit'] as const;

/** Approve or reject a minor and the parent together. */
export function useDecideMinor() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: MinorDecisionInput) => idempotent(() => repositories.minors.decide(input)),
    onSuccess: () => invalidateDomains(client, [...AFFECTED]),
  });
}

/** Link an existing parent account to a second child. */
export function useLinkParent() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (variables: { parentId: ID; childId: ID }) =>
      idempotent(() => repositories.minors.linkParent(variables.parentId, variables.childId)),
    onSuccess: () => invalidateDomains(client, [...AFFECTED]),
  });
}

/** A linked parent records the three consents for a child under 14. */
export function useGiveParentConsent() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (childId: ID) => idempotent(() => repositories.minors.giveParentConsent(childId)),
    onSuccess: () => invalidateDomains(client, [...AFFECTED]),
  });
}
