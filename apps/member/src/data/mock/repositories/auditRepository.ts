import {
  can,
  canEditAnnouncement,
  canManageMember,
  canManageEvent,
  canManageResource,
  canReadAuditFor,
  canViewEventNotes,
} from '@/auth/policy';
import { ForbiddenError, ValidationError } from '@/data/errors';
import type { AuditRepository } from '@/data/repositories';
import { appendAudit, assertCan, db, mockCall, requireSubject } from '@/data/store';
import type {
  AuditLogEntry,
  AuditLogEntryView,
  AuditQuery,
  EntityType,
  ID,
  Subject,
} from '@/domain';
import { clock } from '@/lib/clock';

import { matchesSearch, msg, paginate, personRef } from '../helpers';

/**
 * Audit log (read-only). Scope filtering: audit.read.chapter → entries of chapters in scope;
 * audit.read.national → everything. The audit trail of ONE entity is also shown to people who can
 * manage that entity (e.g. an officer editing their own announcement sees its history).
 */

/** Same limits as the database functions (audit_list, audit_for_entity, audit_for_member, audit_export). */
const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;
const MAX_HISTORY = 500;
const MAX_EXPORT = 5000;

const toView = (entry: AuditLogEntry): AuditLogEntryView => ({
  ...entry,
  actor: entry.actorId ? personRef(entry.actorId) : null,
});

const newestFirst = (a: AuditLogEntry, b: AuditLogEntry): number =>
  b.at.localeCompare(a.at) || b.id.localeCompare(a.id);

function readable(subject: Subject): AuditLogEntry[] {
  const now = clock.now();
  return db
    .list('auditLog')
    .filter((entry) => canReadAuditFor(subject, entry.chapterId, now))
    .sort(newestFirst);
}

/** May the subject see the history of this specific entity even without an audit permission? */
function managesEntity(subject: Subject, entityType: EntityType, entityId: ID): boolean {
  switch (entityType) {
    case 'announcement': {
      const post = db.get('announcements', entityId);
      return !!post && (post.authorId === subject.userId || canEditAnnouncement(subject, post));
    }
    case 'event': {
      const event = db.get('events', entityId);
      return !!event && (canViewEventNotes(subject, event) || canManageEvent(subject, event));
    }
    case 'resource': {
      const resource = db.get('resources', entityId);
      return !!resource && canManageResource(subject, resource, 'update');
    }
    case 'member': {
      const record = db.get('members', entityId);
      return !!record && canManageMember(subject, record);
    }
    default:
      return false;
  }
}

/** audit_list gate: audit.read.chapter anywhere or audit.read.national. */
function assertAuditReader(subject: Subject): void {
  if (!can(subject, 'audit.read.national') && !can(subject, 'audit.read.chapter'))
    throw new ForbiddenError('permission_denied', 'audit.read.chapter');
}

function parseBound(field: 'from' | 'to', value: string | undefined): number | null {
  if (value === undefined || value === '') return null;
  const time = Date.parse(value);
  if (Number.isNaN(time))
    throw new ValidationError(
      { [field]: 'comms.errors.invalidQuery' },
      'comms.errors.invalidQuery',
    );
  return time;
}

/** The database matches the lowercased summary key plus the JSON of its params, nothing else. */
function searchableText(entry: AuditLogEntry): string {
  return entry.summary.kind === 'key'
    ? `${entry.summary.key} ${JSON.stringify(entry.summary.params ?? {})}`
    : JSON.stringify(entry.summary.text);
}

function filtered(subject: Subject, query: AuditQuery): AuditLogEntry[] {
  const from = parseBound('from', query.from);
  const to = parseBound('to', query.to);
  return readable(subject).filter((e) => {
    if (query.action) {
      const matches = query.action.endsWith('.')
        ? e.action.startsWith(query.action)
        : e.action === query.action;
      if (!matches) return false;
    }
    if (query.entityType && query.entityType !== 'all' && e.entityType !== query.entityType)
      return false;
    if (query.actorId && e.actorId !== query.actorId) return false;
    if (query.chapterId !== undefined && e.chapterId !== query.chapterId) return false;
    const at = Date.parse(e.at);
    if (from !== null && at < from) return false;
    if (to !== null && at > to) return false;
    return matchesSearch(query.search, searchableText(e));
  });
}

export function createMockAuditRepository(): AuditRepository {
  return {
    list: (query = {}) =>
      mockCall(() => {
        const subject = requireSubject();
        assertAuditReader(subject);
        const items = filtered(subject, query);
        const pageSize = Math.min(MAX_PAGE_SIZE, query.pageSize ?? DEFAULT_PAGE_SIZE);
        return paginate(items.map(toView), query.page, pageSize);
      }),

    exportEntries: (query = {}) =>
      mockCall((): AuditLogEntryView[] => {
        const subject = requireSubject();
        assertCan(subject, 'audit.read.national');
        const entries = filtered(subject, query).slice(0, MAX_EXPORT).map(toView);
        const filterKeys = Object.entries(query)
          .filter(([key, value]) => value !== undefined && key !== 'page' && key !== 'pageSize')
          .map(([key]) => key)
          .sort()
          .join(',');
        appendAudit(subject, {
          action: 'audit.exported',
          entityType: 'audit',
          entityId: '',
          chapterId: null,
          summary: msg('comms.audit.auditExported', { count: entries.length }),
          metadata: { filterKeys, rowCount: entries.length },
        });
        return entries;
      }),

    forEntity: (entityType, entityId) =>
      mockCall((): AuditLogEntryView[] => {
        const subject = requireSubject();
        const now = clock.now();
        const manages = managesEntity(subject, entityType, entityId);
        return db
          .find('auditLog', (e) => e.entityType === entityType && e.entityId === entityId)
          .filter((e) => manages || canReadAuditFor(subject, e.chapterId, now))
          .sort(newestFirst)
          .slice(0, MAX_HISTORY)
          .map(toView);
      }),

    forMember: (userId) =>
      mockCall((): AuditLogEntryView[] =>
        readable(requireSubject())
          .filter(
            (e) => e.actorId === userId || e.entityId === userId || e.entityId === `ra-${userId}`,
          )
          .slice(0, MAX_HISTORY)
          .map(toView),
      ),
  };
}
