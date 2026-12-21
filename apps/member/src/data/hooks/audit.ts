import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { repositories } from '@/data/registry';
import { idempotent } from '@/data/requestId';
import type { AuditLogEntryView, AuditQuery, EntityType, ID, Paginated } from '@/domain';

import { queryKeys } from './queryKeys';
import { invalidateDomains, type QueryOptions } from './utils';

/** Scope-filtered audit log (paginated). Key: audit.list(query) */
export function useAuditLog(
  query: AuditQuery = {},
  options?: QueryOptions<Paginated<AuditLogEntryView>>,
) {
  return useQuery({
    queryKey: queryKeys.audit.list(query),
    queryFn: () => repositories.audit.list(query),
    placeholderData: (previous) => previous,
    ...options,
  });
}

/** Audit trail of one entity. Key: audit.entity(entityType, entityId) */
export function useEntityAudit(
  entityType: EntityType,
  entityId: ID | null | undefined,
  options?: QueryOptions<AuditLogEntryView[]>,
) {
  return useQuery({
    ...options,
    queryKey: queryKeys.audit.entity(entityType, entityId ?? ''),
    queryFn: () => repositories.audit.forEntity(entityType, entityId ?? ''),
    enabled: !!entityId && (options?.enabled ?? true),
  });
}

/** Actions by or about a member. Key: audit.member(userId) */
export function useMemberAudit(
  userId: ID | null | undefined,
  options?: QueryOptions<AuditLogEntryView[]>,
) {
  return useQuery({
    ...options,
    queryKey: queryKeys.audit.member(userId ?? ''),
    queryFn: () => repositories.audit.forMember(userId ?? ''),
    enabled: !!userId && (options?.enabled ?? true),
  });
}

/**
 * Export the entries of a filter (audit.read.national; at most 5000). The export is itself audited,
 * so the audit lists are refreshed. Resolves with the entries; the page builds the CSV.
 */
export function useExportAudit() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (query: AuditQuery) => idempotent(() => repositories.audit.exportEntries(query)),
    onSuccess: () => invalidateDomains(client, ['audit']),
  });
}

const ENTRY_LOOKUP_PAGE = 100;
const ENTRY_LOOKUP_MAX_PAGES = 50;

/**
 * One audit entry by id, for a deep link (`?entry=`) that is not on the page in view. The
 * repository has no get-by-id (the database has none either), so this walks the unfiltered list,
 * newest first, until it finds the entry. Resolves with null when it is not there.
 * Key: audit.all + entry(id)
 */
export function useAuditEntry(
  entryId: ID | null | undefined,
  options?: QueryOptions<AuditLogEntryView | null>,
) {
  return useQuery({
    ...options,
    queryKey: [...queryKeys.audit.all, 'entry', entryId ?? ''],
    queryFn: async () => {
      for (let page = 1; page <= ENTRY_LOOKUP_MAX_PAGES; page += 1) {
        const result = await repositories.audit.list({ page, pageSize: ENTRY_LOOKUP_PAGE });
        const found = result.items.find((entry) => entry.id === entryId);
        if (found) return found;
        if (page * ENTRY_LOOKUP_PAGE >= result.total) break;
      }
      return null;
    },
    enabled: !!entryId && (options?.enabled ?? true),
  });
}
