import { z } from 'zod';

/**
 * Comms-audit contracts: exact key sets (exported as `*_FIELDS`, collected into
 * supabase/generated/shapes.json and asserted in pgTAP) and the zod schemas the shape check
 * (supabase/tools/shape-check.ts) parses RPC output with. The TS domain types are not edited in M3;
 * every difference from them is an override here (M4 prerequisites):
 *  - BroadcastResult: the database returns `emailCount`; the M4 adapter maps it to `simulatedEmailCount`.
 *  - AuditLogEntryView: `action` and `entityType` are plain strings (AUDIT_ACTIONS and EntityType lack
 *    audit.exported and the codes other items write; they are added before M4), `actorRole` is a plain
 *    string or null ('system' rows) and `scope` is a plain string.
 *  - audit_export returns an array of the same entries (the client builds the CSV; cells that start
 *    with = + - or @ must be prefixed with a single quote).
 */

export const NOTIFICATION_FIELDS = [
  'id',
  'userId',
  'category',
  'title',
  'body',
  'link',
  'actorId',
  'createdAt',
  'readAt',
] as const;
export const NOTIFICATION_PREFERENCES_FIELDS = ['categories', 'digest'] as const;
export const BROADCAST_RESULT_FIELDS = ['recipientCount', 'emailCount'] as const;
export const AUDIT_LOG_ENTRY_FIELDS = [
  'id',
  'at',
  'actorId',
  'actorRole',
  'action',
  'entityType',
  'entityId',
  'chapterId',
  'scope',
  'summary',
  'metadata',
  'actor',
] as const;

const id = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
const isoDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
const localized = z.strictObject({ en: z.string(), bg: z.string() });
const category = z.enum([
  'announcements',
  'events',
  'resources',
  'chapter',
  'approvals',
  'account',
  'system',
]);

// LocalizedMessage { kind: 'key', key, params }; params may hold {en, bg} objects or scalars.
const messageParam = z.union([z.string(), z.number(), z.boolean(), z.null(), localized]);
const message = z.strictObject({
  kind: z.literal('key'),
  key: z.string(),
  params: z.record(z.string(), messageParam),
});

export const notificationSchema = z.strictObject({
  id,
  userId: id,
  category,
  title: message,
  body: message,
  link: z
    .strictObject({
      to: z.string().regex(/^\/(?!\/)/),
      entityType: z.string(),
      entityId: z.string(),
    })
    .nullable(),
  actorId: id.nullable(),
  createdAt: isoDateTime,
  readAt: isoDateTime.nullable(),
});
export const notificationListSchema = z.array(notificationSchema);

const channel = z.strictObject({ inApp: z.boolean(), email: z.boolean() });
export const notificationPreferencesSchema = z.strictObject({
  categories: z.strictObject({
    announcements: channel,
    events: channel,
    resources: channel,
    chapter: channel,
    approvals: channel,
    account: channel,
    system: channel,
    chat: channel,
  }),
  digest: z.enum(['off', 'daily', 'weekly']),
});

export const broadcastResultSchema = z.strictObject({
  recipientCount: z.number().int().min(0),
  emailCount: z.number().int().min(0),
});

const personRef = z.strictObject({ id, displayName: localized, avatarUrl: z.string().nullable() });
const metadataValue = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.null(),
  z.array(z.unknown()),
  z.record(z.string(), z.unknown()),
]);

/** AuditLogEntryViewDb: the app's AuditLogEntryView with action, entityType, actorRole and scope as strings. */
export const auditLogEntryViewDbSchema = z.strictObject({
  id: z.string(),
  at: isoDateTime,
  actorId: id.nullable(),
  actorRole: z.string().nullable(),
  action: z.string(),
  entityType: z.string(),
  entityId: z.string(),
  chapterId: id.nullable(),
  scope: z.string(),
  summary: message,
  metadata: z.record(z.string(), metadataValue),
  actor: personRef.nullable(),
});
export const auditListSchema = z.strictObject({
  items: z.array(auditLogEntryViewDbSchema),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
});
export const auditEntryListSchema = z.array(auditLogEntryViewDbSchema);
