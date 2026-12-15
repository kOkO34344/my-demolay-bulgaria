import type { AuditLogEntryView, AuditQuery, EntityType, ID, Paginated } from '@/domain';

/**
 * Audit log (read-only for clients; entries are written by the server as a side effect of commands).
 * Results are filtered by scope: audit.read.chapter → chapters in scope; audit.read.national → all.
 */
export interface AuditRepository {
  /**
   * GET /api/v1/audit?search=&action=&entity_type=&actor_id=&chapter_id=&from=&to=&page=&page_size=
   * (`audit_list`).
   * @throws ForbiddenError('permission_denied') for a subject who holds neither `audit.read.chapter`
   *   (anywhere) nor `audit.read.national`.
   * @throws ValidationError (`comms.errors.invalidQuery`, field `from` or `to`) for an unparsable date.
   * Page size defaults to 25 and is capped at 100; a page below 1 is page 1. `search` matches the
   * summary key plus the JSON of its params only.
   */
  list(query?: AuditQuery): Promise<Paginated<AuditLogEntryView>>;

  /** GET /api/v1/audit?entity_type={type}&entity_id={id} — newest first, at most 500. */
  forEntity(entityType: EntityType, entityId: ID): Promise<AuditLogEntryView[]>;

  /** GET /api/v1/members/{user_id}/audit — actions by or about the member (newest first, at most 500). */
  forMember(userId: ID): Promise<AuditLogEntryView[]>;

  /**
   * POST /api/v1/audit/export (`audit_export`): the entries matching the filter (no paging, newest
   * first, at most 5000). The client builds the CSV. Writes one `audit.exported` entry.
   * @throws ForbiddenError('permission_denied') without `audit.read.national`.
   * @throws ValidationError as `list`.
   */
  exportEntries(query?: AuditQuery): Promise<AuditLogEntryView[]>;
}
