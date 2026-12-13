import { z } from 'zod';

/**
 * Integration contracts (M3.7): exact key sets (`*_FIELDS`, exported to generated/shapes.json) and strict
 * zod schemas for the two shapes of this item. No domain type is edited; the field types follow
 * apps/member/src/domain/types/translations.ts and chapters.ts. M4 prerequisites (listed in the M3.7 notes):
 *  - the adapter unwraps `{items, total}` for `chapters.summaries()` and `translations.listTasks()`;
 *  - `pendingApprovalCount` now includes draft events awaiting approval;
 *  - translation audit entries carry the source entity type (`announcement|event|resource`), not `translation`;
 *  - a resource description is limited to 5000 characters in SQL while `translationFieldsSchema` allows
 *    20000 for every `description` (the zod schema should use 5000 for resources).
 */

export const CHAPTER_SUMMARY_FIELDS = [
  'chapterId',
  'name',
  'status',
  'memberCount',
  'activeMemberCount',
  'leaderCount',
  'upcomingEventCount',
  'publishedAnnouncementCount30d',
  'pendingApprovalCount',
  'lastActivityAt',
] as const;
export const TRANSLATION_TASK_FIELDS = [
  'id',
  'entityType',
  'entityId',
  'chapterId',
  'title',
  'sourceLocale',
  'locales',
  'updatedAt',
] as const;

const id = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
const isoDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
const localized = z.strictObject({ en: z.string(), bg: z.string() });
const count = z.number().int().min(0);
const translationState = z.enum(['missing', 'needs_review', 'reviewed']);

export const ChapterSummarySchema = z.strictObject({
  chapterId: id,
  name: localized,
  status: z.enum(['active', 'inactive']),
  memberCount: count,
  activeMemberCount: count,
  leaderCount: count,
  upcomingEventCount: count,
  publishedAnnouncementCount30d: count,
  pendingApprovalCount: count,
  lastActivityAt: isoDateTime.nullable(),
});
export const ChapterSummaryListSchema = z.strictObject({
  items: z.array(ChapterSummarySchema),
  total: count,
});

export const TranslationTaskSchema = z.strictObject({
  id: z.string().regex(/^(announcement|event|resource):[0-9a-f-]{36}$/),
  entityType: z.enum(['announcement', 'event', 'resource']),
  entityId: id,
  chapterId: id.nullable(),
  title: localized,
  sourceLocale: z.enum(['en', 'bg']),
  locales: z.strictObject({ en: translationState, bg: translationState }),
  updatedAt: isoDateTime,
});
export const TranslationTaskListSchema = z.strictObject({
  items: z.array(TranslationTaskSchema),
  total: count,
});
