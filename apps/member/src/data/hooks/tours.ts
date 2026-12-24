import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { repositories } from '@/data/registry';
import type { TourKey } from '@/domain';

import { queryKeys } from './queryKeys';
import type { QueryOptions } from './utils';

/** The role tours the signed-in person has seen. Key: tours.seen() */
export function useSeenTours(options?: QueryOptions<TourKey[]>) {
  return useQuery({
    queryKey: queryKeys.tours.seen(),
    queryFn: () => repositories.tours.seen(),
    staleTime: Infinity,
    ...options,
  });
}

/** Marks tours seen (Skip, Done or Open). */
export function useMarkToursSeen() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (keys: readonly TourKey[]) => repositories.tours.markSeen(keys),
    onSuccess: (seen) => {
      client.setQueryData(queryKeys.tours.seen(), seen);
    },
  });
}

/** "Show the tour again": forgets what was seen. */
export function useResetTours() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => repositories.tours.reset(),
    onSuccess: () => {
      client.setQueryData(queryKeys.tours.seen(), [] as TourKey[]);
    },
  });
}
