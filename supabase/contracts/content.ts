import { z } from 'zod';

import { personRefSchema } from './foundation';

/**
 * Content contracts (M3.1). The database returns `AnnouncementView` with two documented differences
 * from the app type (M4 prerequisite: the adapter swaps `storagePath` for a signed URL):
 *  - photos carry `storagePath` instead of `src`;
 *  - attachments carry a nullable `storagePath` (metadata only until the attachment bucket exists in M4).
 * No file under apps/member/src/domain/types changes.
 */

export const POST_VIEW_KEYS = [
  'id',
  'status',
  'audience',
  'chapterId',
  'pinned',
  'translations',
  'translationStatus',
  'authorId',
  'createdAt',
  'updatedAt',
  'submittedAt',
  'publishedAt',
  'archivedAt',
  'reviewerId',
  'reviewNote',
  'attachments',
  'relatedIds',
  'photos',
  'publicMirror',
  'author',
  'reviewer',
  'chapterName',
  'isRead',
  'publicState',
  'publicApprover',
  'canApprovePublic',
] as const;

export const PUBLIC_POSTS_COLUMNS = [
  'id',
  'public_slug',
  'audience_scope',
  'chapter_id',
  'title_en',
  'title_bg',
  'summary_en',
  'summary_bg',
  'body_en',
  'body_bg',
  'published_at',
  'signed_off_at',
  'updated_at',
] as const;

const id = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
const isoDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
const localized = z.strictObject({ en: z.string(), bg: z.string() });
const translation = z.strictObject({ title: z.string(), summary: z.string(), body: z.string() });
const translationState = z.enum(['missing', 'needs_review', 'reviewed']);

export const announcementViewDbSchema = z.strictObject({
  id,
  status: z.enum(['draft', 'submitted', 'published', 'archived']),
  audience: z.strictObject({
    scope: z.enum(['national', 'europe', 'chapter', 'multi_chapter']),
    chapterIds: z.array(id),
    visibility: z.enum(['all_members', 'leadership']),
  }),
  chapterId: id.nullable(),
  pinned: z.boolean(),
  translations: z.strictObject({
    en: translation.optional(),
    bg: translation.optional(),
  }),
  translationStatus: z.strictObject({ en: translationState, bg: translationState }),
  authorId: id,
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
  submittedAt: isoDateTime.nullable(),
  publishedAt: isoDateTime.nullable(),
  archivedAt: isoDateTime.nullable(),
  reviewerId: id.nullable(),
  reviewNote: z.string().nullable(),
  attachments: z.array(
    z.strictObject({
      id: z.string(),
      name: z.string(),
      fileType: z.string(),
      size: z.number().int(),
      storagePath: z.string().nullable(),
    }),
  ),
  relatedIds: z.array(id),
  photos: z.array(
    z.strictObject({
      id,
      storagePath: z.string(),
      width: z.number().int(),
      height: z.number().int(),
      alt: localized,
    }),
  ),
  publicMirror: z.strictObject({
    requested: z.boolean(),
    approvedBy: id.nullable(),
    approvedAt: isoDateTime.nullable(),
  }),
  author: personRefSchema,
  reviewer: personRefSchema.nullable(),
  chapterName: localized.nullable(),
  isRead: z.boolean(),
  publicState: z.enum(['off', 'awaiting_adult', 'approved']),
  publicApprover: personRefSchema.nullable(),
  canApprovePublic: z.boolean(),
});
/** The name the spec uses for the override. */
export const AnnouncementViewDb = announcementViewDbSchema;

export const postListDbSchema = z.strictObject({
  items: z.array(announcementViewDbSchema),
  total: z.number().int(),
});
export const relatedPostsDbSchema = z.array(announcementViewDbSchema);
export const unreadCountDbSchema = z.number().int().min(0);
