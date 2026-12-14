import { z } from 'zod';

import { LOCALES, TRANSLATABLE_ENTITY_TYPES } from '@/domain';
import type { TranslatableEntityType } from '@/domain';
import { TRANSLATION_FIELDS } from '@/domain/rules/translations';

import { LIMITS, idSchema, requiredText } from './common';

/** Translation administration. */

const FIELD_LIMITS: Record<string, number> = {
  title: LIMITS.title,
  summary: LIMITS.summary,
  body: LIMITS.body,
  description: LIMITS.body,
};

/** Fields of one language version, all required (the translation editor saves complete versions). */
export function translationFieldsSchema(entityType: TranslatableEntityType) {
  const shape: Record<string, ReturnType<typeof requiredText>> = {};
  for (const field of TRANSLATION_FIELDS[entityType]) {
    shape[field] = requiredText(FIELD_LIMITS[field] ?? LIMITS.description);
  }
  return z.object(shape);
}

export const translationUpdateSchema = z.object({
  entityType: z.enum(TRANSLATABLE_ENTITY_TYPES, { error: 'validation.selectOption' }),
  entityId: idSchema,
  locale: z.enum(LOCALES, { error: 'validation.selectOption' }),
  fields: z.record(z.string(), z.string()),
  state: z.enum(['needs_review', 'reviewed']).optional(),
});

export const translationReviewSchema = z.object({
  entityType: z.enum(TRANSLATABLE_ENTITY_TYPES, { error: 'validation.selectOption' }),
  entityId: idSchema,
  locale: z.enum(LOCALES, { error: 'validation.selectOption' }),
});
