import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { repositories } from '@/data/registry';
import { idempotent } from '@/data/requestId';
import type {
  AcceptCurrentInput,
  ConsentStatus,
  ParentRenewInput,
  ParentRenewResult,
} from '@/domain';

import { queryKeys } from './queryKeys';
import { invalidateDomains, type QueryOptions } from './utils';

/** What the signed-in person has accepted against the current versions. Key: legal.status() */
export function useConsentStatus(options?: QueryOptions<ConsentStatus>) {
  return useQuery({
    queryKey: queryKeys.legal.status(),
    queryFn: () => repositories.legal.consentStatus(),
    staleTime: 60_000,
    ...options,
  });
}

/** Accepts the current versions of the stale required kinds (and the photo choice). */
export function useAcceptCurrentConsent() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: AcceptCurrentInput) =>
      idempotent(() => repositories.legal.acceptCurrent(input)),
    onSuccess: async (status) => {
      client.setQueryData(queryKeys.legal.status(), status);
      await invalidateDomains(client, ['members', 'audit']);
    },
  });
}

/** A parent confirms the current documents for a child under 14. */
export function useParentRenewConsent() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: ParentRenewInput): Promise<ParentRenewResult> =>
      idempotent(() => repositories.legal.parentRenew(input)),
    onSuccess: () => invalidateDomains(client, ['members', 'legal', 'audit']),
  });
}
