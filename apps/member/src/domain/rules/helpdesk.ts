import type { ID, TicketAction, TicketSide, TicketStatus } from '@/domain';

/**
 * Helpdesk rules: the only transition table, shared by the mock backend (and mirrored by the SQL).
 * Pure TypeScript, no React.
 */

/** Tickets one person may hold in `open` or `answered`. */
export const OPEN_TICKET_CAP = 5;
/** Messages in one thread. */
export const MAX_TICKET_MESSAGES = 50;

/** Does a ticket in this status count against the per-person cap? */
export function countsTowardCap(status: TicketStatus): boolean {
  return status === 'open' || status === 'answered';
}

/**
 * The party a subject acts as on a ticket: `requester` for the owner (always, even when the owner
 * answers other tickets), `staff` for another holder of `helpdesk.answer`, otherwise null (no
 * access).
 */
export function ticketSide(
  subjectUserId: ID,
  ticket: { requesterId: ID },
  canAnswer: boolean,
): TicketSide | null {
  if (ticket.requesterId === subjectUserId) return 'requester';
  return canAnswer ? 'staff' : null;
}

/**
 * Status after an action, or null when the combination is not allowed (`invalid_transition`).
 *   reply: requester open->open, answered->open; staff open|answered->answered
 *   close: open|answered->closed (either side); reopen: closed->open (either side)
 */
export function nextTicketStatus(
  status: TicketStatus,
  action: TicketAction,
  side: TicketSide,
): TicketStatus | null {
  switch (action) {
    case 'reply':
      if (status === 'closed') return null;
      return side === 'requester' ? 'open' : 'answered';
    case 'close':
      return status === 'closed' ? null : 'closed';
    case 'reopen':
      return status === 'closed' ? 'open' : null;
  }
}

/**
 * An answerer never replies to their own ticket (they are its requester, and nobody posts to their
 * own thread as either side). Close and reopen stay allowed.
 */
export function isOwnTicketReplyBlocked(
  subjectUserId: ID,
  ticket: { requesterId: ID },
  canAnswer: boolean,
): boolean {
  return canAnswer && ticket.requesterId === subjectUserId;
}
