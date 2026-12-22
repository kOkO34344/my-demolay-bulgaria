import {
  ticketListSchema,
  ticketQueueCountsSchema,
  ticketViewSchema,
} from '@db/contracts/helpdesk';

import { NotFoundError } from '@/data/errors';
import type { HelpdeskRepository } from '@/data/repositories';
import type { TicketListQuery, TicketSummary, TicketView } from '@/domain';

import { isUuid } from '../dto';
import { fetchAllPages } from '../paging';
import { callRpc, type SupabaseDeps } from '../rpc';

/** `list_tickets` pages hold at most 100 rows; a list without a limit never collects more than 500. */
const PAGE_SIZE = 100;
const MAX_TICKETS = 500;

/** The keys of `list_tickets`; the app's `q` (here `search`) is already named like SQL. */
function listQuery(query: TicketListQuery): Record<string, unknown> {
  const out: Record<string, unknown> = { scope: query.scope };
  if (query.status && query.status !== 'all') out.status = query.status;
  if (query.category && query.category !== 'all') out.category = query.category;
  const search = query.search?.trim();
  if (search) out.search = search;
  return out;
}

/**
 * Supabase implementation of `HelpdeskRepository` (M4a.12). Lists unwrap `{ items, total }` and
 * loop pages when the query has no limit; requester avatars are signed; every write is audited
 * and carries the request id; the limits (five open tickets, 50 messages, closed ticket, own
 * ticket) arrive as the typed errors that `@db/errors` maps from SQL.
 */
export function createSupabaseHelpdeskRepository(deps: SupabaseDeps): HelpdeskRepository {
  const entity = (id: string) => ({ type: 'ticket', id });

  async function view(dto: TicketView): Promise<TicketView> {
    return deps.signer.signPersonRefs(dto);
  }

  async function command(
    name: string,
    args: Record<string, unknown>,
    ticketId: string,
  ): Promise<TicketView> {
    const dto = await callRpc(deps, name, args, {
      audited: true,
      entity: entity(ticketId),
      contract: ticketViewSchema,
    });
    return view(dto);
  }

  return {
    async list(query) {
      const base = listQuery(query);
      let items: TicketSummary[];
      if (query.limit !== undefined) {
        const result = await callRpc(
          deps,
          'list_tickets',
          {
            p_query: {
              ...base,
              limit: Math.min(PAGE_SIZE, Math.max(1, Math.trunc(query.limit))),
              offset: Math.max(0, Math.trunc(query.offset ?? 0)),
            },
          },
          { contract: ticketListSchema },
        );
        items = result.items;
      } else {
        items = await fetchAllPages(
          (request) =>
            callRpc(
              deps,
              'list_tickets',
              { p_query: { ...base, limit: request.pageSize, offset: request.offset } },
              { contract: ticketListSchema },
            ),
          { pageSize: PAGE_SIZE, maxItems: MAX_TICKETS },
        );
      }
      return deps.signer.signPersonRefs(items);
    },

    async get(ticketId) {
      if (!isUuid(ticketId)) throw new NotFoundError('ticket', ticketId);
      const dto = await callRpc(
        deps,
        'get_ticket',
        { p_ticket_id: ticketId },
        { entity: entity(ticketId), contract: ticketViewSchema },
      );
      return view(dto);
    },

    async create(input) {
      const dto = await callRpc(
        deps,
        'create_ticket',
        { p_input: { category: input.category, subject: input.subject, body: input.body } },
        { audited: true, contract: ticketViewSchema },
      );
      return view(dto);
    },

    reply(ticketId, input) {
      if (!isUuid(ticketId)) return Promise.reject(new NotFoundError('ticket', ticketId));
      return command('reply_ticket', { p_ticket_id: ticketId, p_body: input.body }, ticketId);
    },

    close(ticketId) {
      if (!isUuid(ticketId)) return Promise.reject(new NotFoundError('ticket', ticketId));
      return command('close_ticket', { p_ticket_id: ticketId }, ticketId);
    },

    reopen(ticketId) {
      if (!isUuid(ticketId)) return Promise.reject(new NotFoundError('ticket', ticketId));
      return command('reopen_ticket', { p_ticket_id: ticketId }, ticketId);
    },

    async queueCounts() {
      return callRpc(deps, 'queue_counts', {}, { contract: ticketQueueCountsSchema });
    },
  };
}
