import { z } from 'zod';

import { vmsg } from '@/i18n/validation';

import { LIMITS, idSchema, isoDateSchema, optionalText, requiredText } from './common';
import { PHONE_PATTERN } from './members';
import {
  CLAIM_STATES,
  ENRICHMENT_MAX_LENGTH,
  ENRICHMENT_MIN_LENGTH,
  MINOR_DECISIONS,
  PERSON_MEMBER_TYPES,
  PERSON_SORTS,
  SOCIAL_HANDLE_MAX,
  SOCIAL_MEDIA_MAX,
  WAVE_NUMBERS,
} from '../types/people';

/**
 * Command schemas of the people registry (M2d.2). Messages are i18n keys. Imported by path
 * (`@/domain/schemas/people`), not through the barrel.
 */

export const DEM_ID_REGISTRY_PATTERN = /^[0-9A-Za-z-]{3,20}$/;
export const CORRECTIONS_MAX = 500;
export const NAME_MAX = 60;
export const STATUS_TEXT_MAX = 80;

export const waveNumberSchema = z
  .number({ error: 'validation.selectOption' })
  .refine((value) => (WAVE_NUMBERS as readonly number[]).includes(value), {
    error: 'validation.selectOption',
  });

const nullableText = (max: number) =>
  optionalText(max)
    .transform((value) => (value === '' ? null : value))
    .nullable();

const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email({ error: 'validation.invalidEmail' }));

const phoneSchema = z
  .string()
  .trim()
  .regex(PHONE_PATTERN, { error: 'messages.validation.phoneFormat' });

export const personQuerySchema = z.object({
  page: z.number().int().min(1).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
  search: z.string().trim().max(LIMITS.name).optional(),
  chapterId: idSchema.optional(),
  memberType: z.enum([...PERSON_MEMBER_TYPES, 'all']).optional(),
  claimState: z.enum([...CLAIM_STATES, 'all']).optional(),
  wave: z.union([waveNumberSchema, z.literal('none'), z.literal('all')]).optional(),
  noEmail: z.boolean().optional(),
  sort: z.enum(PERSON_SORTS).optional(),
});

const positionSchema = z.object({
  code: z.string().trim().max(60).optional(),
  title: requiredText(120),
  chapterCode: z.string().trim().max(20).optional(),
  since: isoDateSchema.optional(),
});

/** `person_update`: only what an administrator may edit. Unknown keys are stripped. */
export const personUpdateSchema = z.object({
  firstNameEn: requiredText(NAME_MAX).optional(),
  middleNameEn: nullableText(NAME_MAX).optional(),
  lastNameEn: requiredText(NAME_MAX).optional(),
  firstNameBg: nullableText(NAME_MAX).optional(),
  middleNameBg: nullableText(NAME_MAX).optional(),
  lastNameBg: nullableText(NAME_MAX).optional(),
  chapterId: idSchema.optional(),
  memberType: z.enum(PERSON_MEMBER_TYPES, { error: 'validation.selectOption' }).optional(),
  diStatus: nullableText(STATUS_TEXT_MAX).optional(),
  advisorStatus: nullableText(STATUS_TEXT_MAX).optional(),
  positions: z
    .array(positionSchema)
    .max(20, { error: vmsg('validation.selectAtMost', { count: 20 }) })
    .optional(),
  email: emailSchema.nullable().optional(),
  phone: phoneSchema.nullable().optional(),
  addressLine: nullableText(LIMITS.address).optional(),
  city: nullableText(LIMITS.city).optional(),
  postalCode: nullableText(20).optional(),
  country: nullableText(LIMITS.city).optional(),
  birthDate: isoDateSchema.nullable().optional(),
  demId: z
    .string()
    .trim()
    .regex(DEM_ID_REGISTRY_PATTERN, { error: 'signup.errors.demIdFormat' })
    .nullable()
    .optional(),
});

/** The first sign-in: confirmation, corrections and the fields the record lacked. */
export const claimConfirmSchema = z.object({
  corrections: nullableText(CORRECTIONS_MAX).optional(),
  phone: phoneSchema.nullable().optional(),
  addressLine: nullableText(LIMITS.address).optional(),
  city: nullableText(LIMITS.city).optional(),
  postalCode: nullableText(20).optional(),
  country: nullableText(LIMITS.city).optional(),
  birthDate: isoDateSchema.nullable().optional(),
  parentEmail: emailSchema.nullable().optional(),
});

const enrichmentAnswer = z
  .string()
  .trim()
  .max(ENRICHMENT_MAX_LENGTH, {
    error: vmsg('validation.tooLong', { count: ENRICHMENT_MAX_LENGTH }),
  })
  .transform((value) => (value === '' ? null : value))
  .nullable()
  .refine((value) => value === null || value.length >= ENRICHMENT_MIN_LENGTH, {
    error: vmsg('validation.tooShort', { count: ENRICHMENT_MIN_LENGTH }),
  });

export const socialAccountSchema = z.object({
  network: requiredText(SOCIAL_HANDLE_MAX),
  handle: requiredText(SOCIAL_HANDLE_MAX),
});

/** Four optional free-text answers (50 to 500 characters, no suggestion list) and social accounts. */
export const enrichmentInputSchema = z
  .object({
    interestsText: enrichmentAnswer.default(null),
    studyWorkField: enrichmentAnswer.default(null),
    skillsToDevelop: enrichmentAnswer.default(null),
    preferredEventType: enrichmentAnswer.default(null),
    socialMedia: z
      .array(socialAccountSchema)
      .max(SOCIAL_MEDIA_MAX, {
        error: vmsg('validation.selectAtMost', { count: SOCIAL_MEDIA_MAX }),
      })
      .default([]),
  })
  .refine(
    (value) =>
      value.interestsText !== null ||
      value.studyWorkField !== null ||
      value.skillsToDevelop !== null ||
      value.preferredEventType !== null ||
      value.socialMedia.length > 0,
    { error: 'validation.required', path: ['interestsText'] },
  );

export const minorDecisionSchema = z
  .object({
    childId: idSchema,
    decision: z.enum(MINOR_DECISIONS, { error: 'validation.selectOption' }),
    reason: z.string().trim().max(LIMITS.reason).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.decision === 'reject' && (value.reason ?? '').length < 5) {
      ctx.addIssue({
        code: 'custom',
        path: ['reason'],
        message: vmsg('validation.tooShort', { count: 5 }),
      });
    }
  });

export const waveFilterSchema = z.object({
  chapterId: idSchema.optional(),
  personIds: z.array(idSchema).max(5).optional(),
});

export const waveAssignSchema = z.object({
  ids: z.array(idSchema).min(1, { error: 'validation.required' }).max(200),
  wave: waveNumberSchema.nullable(),
});

export type PersonUpdateValues = z.input<typeof personUpdateSchema>;
export type EnrichmentFormValues = z.input<typeof enrichmentInputSchema>;
