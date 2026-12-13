import type { ID, ISODateTime, PersonRef } from './common';

/** open: waiting for the helpdesk. answered: waiting for the requester. closed: done. */
export const TICKET_STATUSES = ['open', 'answered', 'closed'] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

export const TICKET_CATEGORIES = [
  'account',
  'data',
  'event',
  'content',
  'technical',
  'other',
] as const;
export type TicketCategory = (typeof TICKET_CATEGORIES)[number];

/** Which party wrote a message (or acts): the person who raised the ticket, or the helpdesk. */
export const TICKET_SIDES = ['requester', 'staff'] as const;
export type TicketSide = (typeof TICKET_SIDES)[number];

export type TicketAction = 'reply' | 'close' | 'reopen';

export interface TicketMessage {
  id: ID;
  ticketId: ID;
  authorId: ID;
  side: TicketSide;
  body: string;
  createdAt: ISODateTime;
}

/** List row: no message bodies. */
export interface TicketSummary {
  id: ID;
  category: TicketCategory;
  subject: string;
  status: TicketStatus;
  requester: PersonRef;
  /** The requester's home chapter. */
  chapterId: ID | null;
  messageCount: number;
  lastSide: TicketSide;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
  closedAt: ISODateTime | null;
}

export interface TicketView extends TicketSummary {
  messages: TicketMessage[];
}

export interface TicketListQuery {
  /** `mine`: the caller's own tickets. `queue`: every ticket (needs `helpdesk.answer`). */
  scope: 'mine' | 'queue';
  /** Default `all`. */
  status?: TicketStatus | 'all';
  category?: TicketCategory | 'all';
  /** Case-insensitive match on the subject and the message text. */
  search?: string;
  limit?: number;
  offset?: number;
}

export interface TicketCreateInput {
  category: TicketCategory;
  subject: string;
  body: string;
}

export interface TicketReplyInput {
  body: string;
}

export interface TicketQueueCounts {
  open: number;
  answered: number;
}
