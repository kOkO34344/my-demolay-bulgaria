import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { repositories } from '@/data/registry';
import { idempotent } from '@/data/requestId';
import type {
  CreateImportInput,
  ID,
  IntegrationStatus,
  RegistryRowInput,
  ResolveSyncExceptionInput,
  SyncException,
  SyncExceptionQuery,
  SyncJob,
  SyncJobDetail,
} from '@/domain';

import { queryKeys } from './queryKeys';
import { invalidateDomains, type QueryOptions } from './utils';

/** Key: sync.status() */
export function useIntegrationStatus(options?: QueryOptions<IntegrationStatus>) {
  return useQuery({
    queryKey: queryKeys.sync.status(),
    queryFn: () => repositories.sync.getStatus(),
    ...options,
  });
}

/** Import history (no polling: imports are not simulated any more). Key: sync.jobs() */
export function useSyncJobs(options?: QueryOptions<SyncJob[]>) {
  return useQuery({
    queryKey: queryKeys.sync.jobs(),
    queryFn: () => repositories.sync.listJobs(),
    ...options,
  });
}

/** One import with its result and exceptions. Key: sync.job(jobId) */
export function useSyncJob(jobId: ID | null | undefined, options?: QueryOptions<SyncJobDetail>) {
  return useQuery({
    ...options,
    queryKey: queryKeys.sync.job(jobId ?? ''),
    queryFn: () => repositories.sync.getJob(jobId ?? ''),
    enabled: !!jobId && (options?.enabled ?? true),
  });
}

/** Key: sync.exceptions(query) */
export function useSyncExceptions(
  query: SyncExceptionQuery = {},
  options?: QueryOptions<SyncException[]>,
) {
  return useQuery({
    queryKey: queryKeys.sync.exceptions(query),
    queryFn: () => repositories.sync.listExceptions(query),
    ...options,
  });
}

/** Every import write refreshes the sync and audit caches. */
export function useCreateImport() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateImportInput) =>
      idempotent(() => repositories.sync.createImport(input)),
    onSuccess: () => invalidateDomains(client, ['sync', 'audit']),
  });
}

export function useStageImportRows() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ importId, rows }: { importId: ID; rows: RegistryRowInput[] }) =>
      repositories.sync.stageRows(importId, rows),
    onSuccess: () => invalidateDomains(client, ['sync', 'audit']),
  });
}

export function useValidateImport() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (importId: ID) => idempotent(() => repositories.sync.validateImport(importId)),
    onSuccess: () => invalidateDomains(client, ['sync', 'audit', 'notifications']),
  });
}

/** Applying changes roles, imported positions and notifications as well. */
export function useApplyImport() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ importId, planHash }: { importId: ID; planHash: string }) =>
      idempotent(() => repositories.sync.applyImport(importId, planHash)),
    onSuccess: () =>
      invalidateDomains(client, ['sync', 'audit', 'roles', 'members', 'notifications', 'chapters']),
  });
}

export function useDiscardImport() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (importId: ID) => idempotent(() => repositories.sync.discardImport(importId)),
    onSuccess: () => invalidateDomains(client, ['sync', 'audit']),
  });
}

/** Demo mode only: a fictional sample file (the repository method exists in the mock only). */
export function useDemoSample() {
  return useMutation({
    mutationFn: () => {
      const { sync } = repositories;
      if (!sync.demoSample) throw new Error('demoSample is not available');
      return sync.demoSample();
    },
  });
}

export function useResolveSyncException() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: ID; input: ResolveSyncExceptionInput }) =>
      idempotent(() => repositories.sync.resolveException(id, input)),
    onSuccess: () => invalidateDomains(client, ['sync', 'roles', 'members', 'audit', 'chapters']),
  });
}

export function useIgnoreSyncException() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, note }: { id: ID; note: string }) =>
      idempotent(() => repositories.sync.ignoreException(id, note)),
    onSuccess: () => invalidateDomains(client, ['sync', 'audit']),
  });
}
