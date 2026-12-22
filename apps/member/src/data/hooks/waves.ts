import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { repositories } from '@/data/registry';
import { idempotent } from '@/data/requestId';
import type { ID } from '@/domain';
import type {
  RolloutWave,
  WaveFilter,
  WaveNumber,
  WavePreview,
  WaveSendResult,
} from '@/domain/types/people';

import { queryKeys } from './queryKeys';
import { invalidateDomains, type QueryOptions } from './utils';

/** The three waves (`wave.manage`). Key: waves.list() */
export function useWaves(options?: QueryOptions<RolloutWave[]>) {
  return useQuery({
    queryKey: queryKeys.waves.list(),
    queryFn: () => repositories.waves.list(),
    ...options,
  });
}

/** Counts for a wave: never a name. Key: waves.preview(wave, filter) */
export function useWavePreview(
  wave: WaveNumber | null | undefined,
  filter?: WaveFilter,
  options?: QueryOptions<WavePreview>,
) {
  return useQuery({
    refetchOnWindowFocus: false,
    ...options,
    queryKey: queryKeys.waves.preview(wave ?? 1, filter),
    queryFn: () => repositories.waves.preview(wave ?? 1, filter),
    enabled: !!wave && (options?.enabled ?? true),
  });
}

const AFFECTED = ['waves', 'people', 'audit'] as const;

/** Open a wave: one claim link per eligible person. The typed confirmation is the screen's. */
export function useOpenWave() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (variables: { wave: WaveNumber; filter?: WaveFilter }): Promise<WaveSendResult> =>
      idempotent(() =>
        repositories.waves.open(variables.wave, {
          ...(variables.filter ? { filter: variables.filter } : {}),
          confirm: true,
        }),
      ),
    onSuccess: () => invalidateDomains(client, [...AFFECTED]),
  });
}

export function useRemindWave() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (variables: { wave: WaveNumber; filter?: WaveFilter }): Promise<WaveSendResult> =>
      idempotent(() =>
        repositories.waves.remind(variables.wave, {
          ...(variables.filter ? { filter: variables.filter } : {}),
          confirm: true,
        }),
      ),
    onSuccess: () => invalidateDomains(client, [...AFFECTED]),
  });
}

export function useCloseWave() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (wave: WaveNumber) => idempotent(() => repositories.waves.close(wave)),
    onSuccess: () => invalidateDomains(client, [...AFFECTED]),
  });
}

/** "Send link now" for a person of an open wave. */
export function useSendClaimLink() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (personId: ID) => idempotent(() => repositories.waves.sendOne(personId)),
    onSuccess: () => invalidateDomains(client, [...AFFECTED]),
  });
}
