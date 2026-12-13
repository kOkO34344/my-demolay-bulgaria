import { z } from 'zod';

import {
  FILE_TYPES,
  RESOURCE_CATEGORIES,
  RESOURCE_LANGUAGES,
  RESOURCE_STATUSES,
  RESOURCE_VISIBILITIES,
  TRANSLATION_STATES,
} from '@/domain';

import { personRefSchema } from './foundation';

/**
 * Resources contracts (M3.3). The app has no `resourceViewSchema`, and M3 changes no domain types or
 * schemas, so the strict zod schemas the shape check parses `get_resource`, `list_resources`,
 * `create_resource` and `archive_resource` with live here. They are built from the existing domain enums
 * and the foundation's PersonRef. M4 prerequisite: the Supabase resource repository adapter maps these
 * shapes to `ResourceView` (identical key set; `translations` omits a language with no text, which the
 * `Translations<ResourceTranslation>` type already allows).
 *
 * `request_resource_download` is not parsed here: its key set is asserted in pgTAP only
 * (83_resources_download.sql); it returns storage coordinates, never a URL, for the M4 edge function.
 */

export const RESOURCE_VIEW_KEYS = [
  'archivedAt',
  'category',
  'chapterId',
  'chapterName',
  'createdAt',
  'downloadCount',
  'fileName',
  'fileSize',
  'fileType',
  'id',
  'language',
  'status',
  'translationStatus',
  'translations',
  'updatedAt',
  'uploadedBy',
  'uploader',
  'version',
  'visibility',
] as const;

const id = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
const isoDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
const localized = z.strictObject({ en: z.string(), bg: z.string() });
const translation = z.strictObject({ title: z.string(), description: z.string() });
const translationState = z.enum(TRANSLATION_STATES);

export const resourceViewSchema = z.strictObject({
  id,
  translations: z.strictObject({ en: translation.optional(), bg: translation.optional() }),
  translationStatus: z.strictObject({ en: translationState, bg: translationState }),
  category: z.enum(RESOURCE_CATEGORIES),
  language: z.enum(RESOURCE_LANGUAGES),
  fileType: z.enum(FILE_TYPES),
  fileName: z.string().min(1),
  fileSize: z.number().int().min(1),
  version: z.string().regex(/^\d{1,3}(\.\d{1,3}){0,2}$/),
  chapterId: id.nullable(),
  visibility: z.enum(RESOURCE_VISIBILITIES),
  status: z.enum(RESOURCE_STATUSES),
  uploadedBy: id,
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
  archivedAt: isoDateTime.nullable(),
  downloadCount: z.number().int().min(0),
  uploader: personRefSchema,
  chapterName: localized.nullable(),
});

export const resourceListSchema = z.strictObject({
  items: z.array(resourceViewSchema),
  total: z.number().int().min(0),
});
