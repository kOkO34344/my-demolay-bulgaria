import { auditEntryListSchema, auditListSchema } from '@db/contracts/comms-audit';

import type { AuditRepository } from '@/data/repositories';
import type { AuditLogEntryView, AuditQuery } from '@/domain';

import { isUuid } from '../dto';
import { labelMessage } from '../messageLabels';
import { callRpc, type SupabaseDeps } from '../rpc';

/** The keys `audit_query_rows` reads; any other key of the app query is not sent. */
const TEXT_KEYS = ['search', 'action', 'entityType', 'from', 'to'] as const;

/**
 * The query as SQL wants it. `actorId` and `chapterId` must be UUIDs (anything else is PT422
 * `comms.errors.invalidQuery`), so only valid ones are sent; `chapterId: null` means national rows.
 */
function toQuery(query: AuditQuery): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of TEXT_KEYS) {
    const value = query[key];
    if (typeof value === 'string' && value !== '') out[key] = value;
  }
  if (isUuid(query.actorId)) out.actorId = query.actorId;
  if (query.chapterId === null) out.chapterId = null;
  else if (isUuid(query.chapterId)) out.chapterId = query.chapterId;
  if (query.page !== undefined) out.page = query.page;
  if (query.pageSize !== undefined) out.pageSize = query.pageSize;
  return out;
}

/**
 * Supabase implementation of `AuditRepository` (M4a.9). Entries arrive with the actor as a person
 * reference whose avatar path is signed here. `forEntity` and `forMember` resolve `[]` for people
 * without an audit permission (SQL returns `[]`, not an error; decision 30).
 */
export function createSupabaseAuditRepository(deps: SupabaseDeps): AuditRepository {
  const toViews = (items: unknown): Promise<AuditLogEntryView[]> =>
    deps.signer.signPersonRefs(
      (items as AuditLogEntryView[]).map((entry) => ({
        ...entry,
        summary: labelMessage(entry.summary),
      })),
    );

  return {
    async list(query = {}) {
      const result = await callRpc(
        deps,
        'audit_list',
        { p_query: toQuery(query) },
        { contract: auditListSchema },
      );
      return {
        items: await toViews(result.items),
        total: result.total,
        page: result.page,
        pageSize: result.pageSize,
      };
    },

    async forEntity(entityType, entityId) {
      const rows = await callRpc(
        deps,
        'audit_for_entity',
        { p_entity_type: entityType, p_entity_id: entityId },
        { contract: auditEntryListSchema },
      );
      return toViews(rows ?? []);
    },

    async forMember(userId) {
      if (!isUuid(userId)) return [];
      const rows = await callRpc(
        deps,
        'audit_for_member',
        { p_user_id: userId },
        { contract: auditEntryListSchema },
      );
      return toViews(rows ?? []);
    },

    async exportEntries(query = {}) {
      // Paging keys are not part of an export (SQL ignores them; the filter keys are audited).
      const { page: _page, pageSize: _pageSize, ...filter } = toQuery(query);
      const rows = await callRpc(
        deps,
        'audit_export',
        { p_query: filter },
        { contract: auditEntryListSchema },
      );
      return toViews(rows ?? []);
    },
  };
}
