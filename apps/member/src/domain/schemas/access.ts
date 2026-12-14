import { z } from 'zod';

import { ROLE_DEFINITIONS } from '@/auth/roles';
import { isSpecialAssignable } from '@/auth/specialAssignments';
import { PERMISSIONS, ROLES } from '@/domain';
import { DB_LIMITS } from '@/domain/limits';
import { vmsg } from '@/i18n/validation';

import {
  LIMITS,
  MIN_REASON_LENGTH,
  idSchema,
  isoDateTimeSchema,
  localizedTextSchema,
  optionalText,
  requiredText,
  scopeLevelSchema,
  scopeSchema,
} from './common';

/** Roles, special (time-boxed) permissions and position-to-role mappings. */

export const roleSchema = z.enum(ROLES, { error: 'validation.selectOption' });

export const roleAssignmentInputSchema = z
  .object({
    userId: idSchema,
    role: roleSchema,
    scope: scopeSchema,
    reason: requiredText(LIMITS.reason, MIN_REASON_LENGTH),
  })
  .superRefine((input, ctx) => {
    if (!ROLE_DEFINITIONS[input.role].allowedScopeLevels.includes(input.scope.level)) {
      ctx.addIssue({
        code: 'custom',
        path: ['scope', 'level'],
        message: 'messages.validation.scopeNotAllowedForRole',
      });
    }
  });

export const specialAssignmentInputSchema = z
  .object({
    userId: idSchema,
    permission: z.enum(PERMISSIONS, { error: 'validation.selectOption' }),
    scope: scopeSchema,
    startsAt: isoDateTimeSchema,
    endsAt: isoDateTimeSchema,
    reason: requiredText(LIMITS.reason, MIN_REASON_LENGTH),
    approverId: idSchema,
  })
  .superRefine((input, ctx) => {
    const start = Date.parse(input.startsAt);
    const end = Date.parse(input.endsAt);
    if (end <= start) {
      ctx.addIssue({ code: 'custom', path: ['endsAt'], message: 'validation.endBeforeStart' });
    } else if (end > start + DB_LIMITS.SPECIAL_MAX_DAYS * 86_400_000) {
      // The database refuses a window longer than 180 days (check_special_window).
      ctx.addIssue({ code: 'custom', path: ['endsAt'], message: 'dbCore.errors.invalidDuration' });
    }
    if (!isSpecialAssignable(input.permission)) {
      ctx.addIssue({
        code: 'custom',
        path: ['permission'],
        message: 'validation.selectOption',
      });
    }
    if (input.approverId === input.userId) {
      ctx.addIssue({
        code: 'custom',
        path: ['approverId'],
        message: 'messages.validation.approverIsRecipient',
      });
    }
  });

export const roleRemovalInputSchema = z.object({
  assignmentId: idSchema,
  reason: requiredText(LIMITS.reason, MIN_REASON_LENGTH),
});

export const revokeSpecialAssignmentSchema = z.object({
  reason: requiredText(LIMITS.reason, MIN_REASON_LENGTH),
});

/** Registry position codes: upper-case letters, digits and underscores, e.g. "CH_SECRETARY". */
export const POSITION_CODE_PATTERN = /^[A-Z][A-Z0-9_]{1,63}$/;

export const positionMappingInputSchema = z
  .object({
    positionCode: z
      .string()
      .trim()
      .toUpperCase()
      .regex(POSITION_CODE_PATTERN, { error: 'messages.validation.positionCodeFormat' }),
    positionTitle: localizedTextSchema(LIMITS.title),
    /** null = the office carries no application role. */
    role: roleSchema
      .refine((role) => role !== 'sysadmin', { error: 'dbCore.errors.invalidInput' })
      .nullable(),
    /** One of the four non-self levels, also for "no role" (the database requires a level). */
    scopeLevel: scopeLevelSchema.refine((level) => level !== 'self', {
      error: 'validation.selectOption',
    }),
    priority: z
      .number({ error: 'validation.invalidNumber' })
      .int({ error: 'validation.invalidNumber' })
      .min(0, { error: vmsg('validation.tooSmall', { count: 0 }) })
      .max(LIMITS.priority, { error: vmsg('validation.tooBig', { count: LIMITS.priority }) }),
    active: z.boolean(),
    notes: optionalText(LIMITS.notes),
  })
  .superRefine((input, ctx) => {
    if (
      input.role !== null &&
      !ROLE_DEFINITIONS[input.role].allowedScopeLevels.includes(input.scopeLevel)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['scopeLevel'],
        message: 'dbCore.errors.invalidScope',
      });
    }
  });

export type RoleAssignmentInputValues = z.infer<typeof roleAssignmentInputSchema>;
export type SpecialAssignmentInputValues = z.infer<typeof specialAssignmentInputSchema>;
export type PositionMappingInputValues = z.infer<typeof positionMappingInputSchema>;
