import { z } from 'zod';

import { TICKET_CATEGORIES } from '@/domain';

import { requiredText } from './common';

/** Helpdesk command inputs. Messages are i18n keys (see src/i18n/validation.ts). */

export const TICKET_SUBJECT_MAX = 120;
export const TICKET_BODY_MAX = 2_000;

export const ticketCreateSchema = z.object({
  category: z.enum(TICKET_CATEGORIES, { error: 'validation.selectOption' }),
  subject: requiredText(TICKET_SUBJECT_MAX),
  body: requiredText(TICKET_BODY_MAX),
});

export const ticketReplySchema = z.object({
  body: requiredText(TICKET_BODY_MAX),
});

export type TicketCreateValues = z.input<typeof ticketCreateSchema>;
