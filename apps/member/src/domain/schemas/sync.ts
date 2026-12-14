import { z } from 'zod';

import { REGISTRY_MEMBER_TYPES, REGISTRY_STATUSES, SYNC_RESOLUTION_ACTIONS } from '@/domain';
import { vmsg } from '@/i18n/validation';

import { LIMITS, idSchema, isoDateSchema, requiredText } from './common';

/** Registry import: file rows, import header, exception resolutions. */

const CHAPTER_CODE_PATTERN = /^[A-Z0-9_-]{2,32}$/;
const POSITION_CODE_PATTERN = /^[A-Z0-9_-]{1,64}$/;
export const REGISTRY_ROW_LIMITS = { text: 80, title: 160, demId: 40, rows: 5000, batch: 500 };

const rowText = (max = REGISTRY_ROW_LIMITS.text) =>
  z
    .string({ error: 'validation.required' })
    .trim()
    .min(1, { error: 'validation.required' })
    .max(max, { error: vmsg('validation.tooLong', { count: max }) });

const upper = (value: unknown): unknown =>
  typeof value === 'string' ? value.toUpperCase() : value;
/** An empty or missing optional text becomes null. */
const emptyToNull = (value: unknown): unknown =>
  typeof value === 'string' && value.trim() === '' ? null : value;

export const registryRowSchema = z
  .object({
    rowNo: z.number({ error: 'validation.required' }).int().min(1),
    externalRef: rowText(),
    demId: z.preprocess(upper, rowText(REGISTRY_ROW_LIMITS.demId)),
    firstName: rowText(),
    lastName: rowText(),
    birthDate: isoDateSchema,
    chapterCode: z.preprocess(
      upper,
      z
        .string({ error: 'validation.required' })
        .trim()
        .regex(CHAPTER_CODE_PATTERN, { error: 'validation.invalidFormat' }),
    ),
    positionCode: z.preprocess(
      (value) => upper(emptyToNull(value)),
      z
        .string()
        .trim()
        .regex(POSITION_CODE_PATTERN, { error: 'validation.invalidFormat' })
        .nullish(),
    ),
    positionTitleEn: z.preprocess(
      emptyToNull,
      z
        .string()
        .trim()
        .max(REGISTRY_ROW_LIMITS.title, {
          error: vmsg('validation.tooLong', { count: REGISTRY_ROW_LIMITS.title }),
        })
        .nullish(),
    ),
    positionTitleBg: z.preprocess(
      emptyToNull,
      z
        .string()
        .trim()
        .max(REGISTRY_ROW_LIMITS.title, {
          error: vmsg('validation.tooLong', { count: REGISTRY_ROW_LIMITS.title }),
        })
        .nullish(),
    ),
    memberType: z.enum(REGISTRY_MEMBER_TYPES, { error: 'validation.selectOption' }),
    parentalConsentDate: z.preprocess(emptyToNull, isoDateSchema.nullish()),
    registryStatus: z.enum(REGISTRY_STATUSES, { error: 'validation.selectOption' }),
  })
  .strict();

export const createImportSchema = z.object({
  filename: requiredText(LIMITS.fileName),
  sha256: z.string().regex(/^[0-9a-f]{64}$/, { error: 'validation.invalidFormat' }),
  rowCount: z
    .number({ error: 'validation.required' })
    .int()
    .min(0)
    .max(REGISTRY_ROW_LIMITS.rows, { error: 'validation.invalidFormat' }),
});

export const resolveSyncExceptionSchema = z
  .object({
    action: z.enum(SYNC_RESOLUTION_ACTIONS, { error: 'validation.selectOption' }),
    note: requiredText(LIMITS.note),
    mappingId: idSchema.nullable().optional(),
    chapterId: idSchema.nullable().optional(),
  })
  .superRefine((input, ctx) => {
    if (input.action === 'map_position' && !input.mappingId) {
      ctx.addIssue({ code: 'custom', path: ['mappingId'], message: 'validation.selectOption' });
    }
    if (input.action === 'assign_chapter' && !input.chapterId) {
      ctx.addIssue({ code: 'custom', path: ['chapterId'], message: 'validation.selectOption' });
    }
  });

export const ignoreSyncExceptionSchema = z.object({ note: requiredText(LIMITS.note) });

export { CHAPTER_CODE_PATTERN };
