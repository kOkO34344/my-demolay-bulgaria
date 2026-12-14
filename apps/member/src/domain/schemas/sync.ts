import { z } from 'zod';

import { SYNC_RESOLUTION_ACTIONS } from '@/domain';

import { LIMITS, idSchema, requiredText } from './common';

/** Synchronisation exceptions. */

export const resolveSyncExceptionSchema = z
  .object({
    action: z.enum(SYNC_RESOLUTION_ACTIONS, { error: 'validation.selectOption' }),
    note: requiredText(LIMITS.note),
    mappingId: idSchema.nullable().optional(),
  })
  .superRefine((input, ctx) => {
    if (input.action === 'map_position' && !input.mappingId) {
      ctx.addIssue({ code: 'custom', path: ['mappingId'], message: 'validation.selectOption' });
    }
  });

export const ignoreSyncExceptionSchema = z.object({ note: requiredText(LIMITS.note) });
