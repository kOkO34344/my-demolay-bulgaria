import { z } from 'zod';

import { AUDIENCE_SCOPES, AUDIENCE_VISIBILITIES, FILE_TYPES } from '@/domain';
import { translationCompletenessErrors } from '@/domain/rules/translations';
import { vmsg } from '@/i18n/validation';

import { LIMITS, idSchema, optionalText, requiredText } from './common';

/**
 * Announcement command schemas.
 *  - `announcementInputSchema`: create/update of a DRAFT — any language may be partial, but at least
 *    one language needs a title.
 *  - `announcementReadySchema`: content that is submitted or published — complete EN **and** BG
 *    (title, summary, body). Errors land on `translations.<lang>.<field>`.
 */

export const announcementTranslationSchema = z.object({
  title: optionalText(LIMITS.title),
  summary: optionalText(LIMITS.summary),
  body: optionalText(LIMITS.body),
});

export const audienceSchema = z
  .object({
    scope: z.enum(AUDIENCE_SCOPES, { error: 'validation.selectOption' }),
    chapterIds: z.array(idSchema),
    visibility: z.enum(AUDIENCE_VISIBILITIES, { error: 'validation.selectOption' }),
  })
  .superRefine((audience, ctx) => {
    const count = new Set(audience.chapterIds).size;
    if (audience.scope === 'chapter' && count !== 1) {
      ctx.addIssue({ code: 'custom', path: ['chapterIds'], message: 'validation.selectOption' });
    }
    if (audience.scope === 'multi_chapter' && count < 2) {
      ctx.addIssue({
        code: 'custom',
        path: ['chapterIds'],
        message: vmsg('validation.selectAtLeast', { count: 2 }),
      });
    }
  });

export const attachmentSchema = z.object({
  id: idSchema,
  name: requiredText(LIMITS.fileName),
  fileType: z.enum(FILE_TYPES, { error: 'validation.selectOption' }),
  size: z
    .number({ error: 'validation.invalidNumber' })
    .int({ error: 'validation.invalidNumber' })
    .min(1, { error: vmsg('validation.tooSmall', { count: 1 }) })
    .max(LIMITS.fileSize, { error: vmsg('validation.tooBig', { count: LIMITS.fileSize }) }),
});

/**
 * Browser-made JPEG/PNG/WebP data URLs, seeded images under the app's own /images/ folder, or an
 * `https:` URL (a signed Storage URL of a saved photo; `http:` is the local stack). Each /images/ path segment is a plain name,
 * so no '..', no '//' and no other host.
 */
const PHOTO_SRC =
  /^(?:data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+|\/images(?:\/[A-Za-z0-9_-]+)+\.(?:jpe?g|png|webp)|https?:\/\/[^\s]+)$/;

const photoEdgeSchema = z
  .number({ error: 'validation.invalidNumber' })
  .int({ error: 'validation.invalidNumber' })
  .min(1, { error: vmsg('validation.tooSmall', { count: 1 }) })
  .max(LIMITS.photoEdge, { error: vmsg('validation.tooBig', { count: LIMITS.photoEdge }) });

export const postPhotoSchema = z.object({
  id: idSchema,
  storagePath: z.string().optional(),
  src: z
    .string()
    .max(LIMITS.photoSrc, { error: 'messages.validation.photoTooLarge' })
    .regex(PHOTO_SRC, { error: 'messages.validation.photoInvalid' }),
  width: photoEdgeSchema,
  height: photoEdgeSchema,
  alt: z.object({ en: optionalText(LIMITS.photoAlt), bg: optionalText(LIMITS.photoAlt) }),
});

const announcementBaseSchema = z.object({
  translations: z.object({
    en: announcementTranslationSchema.optional(),
    bg: announcementTranslationSchema.optional(),
  }),
  audience: audienceSchema,
  pinned: z.boolean(),
  attachments: z.array(attachmentSchema).max(LIMITS.attachments, {
    error: vmsg('validation.selectAtMost', { count: LIMITS.attachments }),
  }),
  relatedIds: z
    .array(idSchema)
    .max(LIMITS.related, { error: vmsg('validation.selectAtMost', { count: LIMITS.related }) }),
  photos: z
    .array(postPhotoSchema)
    .max(LIMITS.photos, { error: vmsg('validation.selectAtMost', { count: LIMITS.photos }) }),
  publicMirror: z.boolean(),
});

type AnnouncementBase = z.infer<typeof announcementBaseSchema>;

/** Rules for both drafts and ready content: the public site only takes posts every member may read. */
function checkPublicMirror(input: AnnouncementBase, ctx: z.RefinementCtx): void {
  if (input.publicMirror && input.audience.visibility !== 'all_members') {
    ctx.addIssue({
      code: 'custom',
      path: ['publicMirror'],
      message: 'messages.validation.publicNeedsAllMembers',
    });
  }
}

/** Submitted / published photos need a description in both languages (screen readers). */
function checkPhotoDescriptions(input: AnnouncementBase, ctx: z.RefinementCtx): void {
  input.photos.forEach((photo, index) => {
    for (const locale of ['en', 'bg'] as const) {
      if (photo.alt[locale].length === 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['photos', index, 'alt', locale],
          message: 'messages.validation.photoDescriptionRequired',
        });
      }
    }
  });
}

/** Draft: at least one language must have a title. */
export const announcementInputSchema = announcementBaseSchema.superRefine((input, ctx) => {
  const en = input.translations.en?.title ?? '';
  const bg = input.translations.bg?.title ?? '';
  if (en.length === 0 && bg.length === 0) {
    ctx.addIssue({
      code: 'custom',
      path: ['translations', 'en', 'title'],
      message: 'messages.validation.titleInOneLanguage',
    });
  }
  checkPublicMirror(input, ctx);
});

/** Submitted / published: complete in both languages. */
export const announcementReadySchema = announcementBaseSchema.superRefine((input, ctx) => {
  const errors = translationCompletenessErrors('announcement', input.translations);
  for (const [path, message] of Object.entries(errors)) {
    ctx.addIssue({ code: 'custom', path: path.split('.'), message });
  }
  checkPublicMirror(input, ctx);
  checkPhotoDescriptions(input, ctx);
});

export const returnToDraftSchema = z.object({ note: requiredText(LIMITS.note) });

export type AnnouncementInputValues = z.infer<typeof announcementInputSchema>;
