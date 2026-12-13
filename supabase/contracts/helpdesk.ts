import { z } from 'zod';

import { TICKET_CATEGORIES, TICKET_SIDES, TICKET_STATUSES } from '@/domain';

import { personRefSchema } from './foundation';

/**
 * Helpdesk contracts (M2b.6). Strict zod schemas written to the shape of the app's `TicketSummary`,
 * `TicketView` and `TicketMessage` (apps/member/src/domain/types/helpdesk.ts); the contract does not
 * import those types and changes none. The key sets are exported as `*_FIELDS` constants (they go to
 * `supabase/generated/shapes.json` and are asserted in pgTAP).
 *
 * `list_tickets` returns `{ items, total }`: the M4 adapter unwraps it to `TicketSummary[]`. `queue_counts`
 * returns `TicketQueueCounts`. Differences from the app types (M4 prerequisites): `requester.avatarUrl`
 * carries a storage path (or null) until M4 swaps in signed URLs.
 */

export const HELPDESK_TICKET_SUMMARY_FIELDS = [
  'category',
  'chapterId',
  'closedAt',
  'createdAt',
  'id',
  'lastSide',
  'messageCount',
  'requester',
  'status',
  'subject',
  'updatedAt',
] as const;
export const HELPDESK_TICKET_VIEW_FIELDS = [...HELPDESK_TICKET_SUMMARY_FIELDS, 'messages'] as const;
export const HELPDESK_MESSAGE_FIELDS = [
  'authorId',
  'body',
  'createdAt',
  'id',
  'side',
  'ticketId',
] as const;
export const HELPDESK_LIST_FIELDS = ['items', 'total'] as const;
export const HELPDESK_QUEUE_COUNTS_FIELDS = ['answered', 'open'] as const;

const id = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
const isoDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);

export const ticketMessageSchema = z.strictObject({
  id,
  ticketId: id,
  authorId: id,
  side: z.enum(TICKET_SIDES),
  body: z.string().min(1).max(2000),
  createdAt: isoDateTime,
});

const summaryShape = {
  id,
  category: z.enum(TICKET_CATEGORIES),
  subject: z.string().min(1).max(120),
  status: z.enum(TICKET_STATUSES),
  requester: personRefSchema,
  chapterId: id.nullable(),
  messageCount: z.number().int().min(0).max(50),
  lastSide: z.enum(TICKET_SIDES),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
  closedAt: isoDateTime.nullable(),
};

export const ticketSummarySchema = z.strictObject(summaryShape);
export const ticketViewSchema = z.strictObject({
  ...summaryShape,
  messages: z.array(ticketMessageSchema),
});

export const ticketListSchema = z.strictObject({
  items: z.array(ticketSummarySchema),
  total: z.number().int().min(0),
});

export const ticketQueueCountsSchema = z.strictObject({
  open: z.number().int().min(0),
  answered: z.number().int().min(0),
});
