import type {
  ID,
  TicketCreateInput,
  TicketListQuery,
  TicketQueueCounts,
  TicketReplyInput,
  TicketSummary,
  TicketView,
} from '@/domain';

/**
 * Helpdesk: raise and follow tickets (every signed-in member), answer them (holders of
 * `helpdesk.answer`). A ticket is visible only to its requester and to answerers; anyone else gets
 * NotFoundError, never "forbidden". Ticket text never reaches audit metadata or notifications.
 */
export interface HelpdeskRepository {
  /** GET /api/v1/helpdesk/tickets?scope=mine|queue&status=&category=&q= (queue needs helpdesk.answer). */
  list(query: TicketListQuery): Promise<TicketSummary[]>;

  /** GET /api/v1/helpdesk/tickets/{ticket_id} — an answerer reading someone else's ticket is audited. */
  get(ticketId: ID): Promise<TicketView>;

  /** POST /api/v1/helpdesk/tickets — helpdesk.create; at most 5 tickets open or answered. */
  create(input: TicketCreateInput): Promise<TicketView>;

  /** POST /api/v1/helpdesk/tickets/{ticket_id}/reply — never on one's own ticket as an answerer. */
  reply(ticketId: ID, input: TicketReplyInput): Promise<TicketView>;

  /** POST /api/v1/helpdesk/tickets/{ticket_id}/close — either side. */
  close(ticketId: ID): Promise<TicketView>;

  /** POST /api/v1/helpdesk/tickets/{ticket_id}/reopen — either side; same cap as create. */
  reopen(ticketId: ID): Promise<TicketView>;

  /** GET /api/v1/helpdesk/queue/counts — helpdesk.answer only. */
  queueCounts(): Promise<TicketQueueCounts>;

  /**
   * The DeMolay Europe coordinator's address for the "DeMolay worldwide" page (M2g.6), from the
   * setting `europe_coordinator_email` a system administrator sets. `null` while it is empty, and
   * the page then hides the contact button. Any signed-in member may read it.
   */
  europeCoordinatorEmail(): Promise<string | null>;
}
