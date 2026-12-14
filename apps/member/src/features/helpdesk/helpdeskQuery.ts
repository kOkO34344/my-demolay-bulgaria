import {
  TICKET_CATEGORIES,
  TICKET_STATUSES,
  type TicketCategory,
  type TicketListQuery,
  type TicketStatus,
} from '@/domain';

/**
 * URL state of the helpdesk screens.
 *   /helpdesk?ticket=<id>&status=<open|answered|closed|all>
 *   /helpdesk/queue?ticket=<id>&status=&category=&q=
 * `status` defaults to `all` on /helpdesk and to `open` in the queue; defaults stay out of the URL.
 */
export type HelpdeskScope = 'mine' | 'queue';

export interface HelpdeskUrlState {
  /** Ticket id of the open drawer, or null. */
  ticket: string | null;
  status: TicketStatus | 'all';
  category: TicketCategory | 'all';
  q: string;
}

export function defaultStatus(scope: HelpdeskScope): HelpdeskUrlState['status'] {
  return scope === 'queue' ? 'open' : 'all';
}

export function defaultHelpdeskState(scope: HelpdeskScope): HelpdeskUrlState {
  return { ticket: null, status: defaultStatus(scope), category: 'all', q: '' };
}

function oneOf<T extends string>(value: string | null, allowed: readonly T[]): T | null {
  return value !== null && (allowed as readonly string[]).includes(value) ? (value as T) : null;
}

export function parseHelpdeskQuery(
  params: URLSearchParams,
  scope: HelpdeskScope,
): HelpdeskUrlState {
  const ticket = params.get('ticket')?.trim();
  return {
    ticket: ticket ? ticket : null,
    status:
      params.get('status') === 'all'
        ? 'all'
        : (oneOf(params.get('status'), TICKET_STATUSES) ?? defaultStatus(scope)),
    // Only the queue filters by category and text.
    category:
      scope === 'queue' ? (oneOf(params.get('category'), TICKET_CATEGORIES) ?? 'all') : 'all',
    q: scope === 'queue' ? (params.get('q') ?? '').trim() : '',
  };
}

export function serializeHelpdeskQuery(
  state: HelpdeskUrlState,
  scope: HelpdeskScope,
): URLSearchParams {
  const params = new URLSearchParams();
  if (state.ticket) params.set('ticket', state.ticket);
  if (state.status !== defaultStatus(scope)) params.set('status', state.status);
  if (scope === 'queue') {
    if (state.category !== 'all') params.set('category', state.category);
    if (state.q) params.set('q', state.q);
  }
  return params;
}

/** Any list filter (the drawer's `ticket` is not one) differs from the default. */
export function hasActiveHelpdeskFilters(state: HelpdeskUrlState, scope: HelpdeskScope): boolean {
  return state.status !== defaultStatus(scope) || state.category !== 'all' || !!state.q;
}

/** The queue's repository query. The own list is fetched whole and filtered by status in the UI. */
export function toQueueQuery(state: HelpdeskUrlState): TicketListQuery {
  return {
    scope: 'queue',
    status: state.status,
    ...(state.category !== 'all' ? { category: state.category } : {}),
    ...(state.q ? { search: state.q } : {}),
  };
}

export const MINE_QUERY: TicketListQuery = { scope: 'mine' };
