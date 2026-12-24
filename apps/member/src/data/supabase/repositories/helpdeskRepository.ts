import {
  ticketListSchema,
  ticketQueueCountsSchema,
  ticketViewSchema,
} from '@db/contracts/helpdesk';

import { NotFoundError } from '@/data/errors';
import type { HelpdeskRepository } from '@/data/repositories';
import type { ID, TicketListQuery, TicketSummary } from '@/domain';

import { isUuid } from '../dto';
import { fetchAllPages } from '../paging';
import { callRpc, type SupabaseDeps } from '../rpc';

/** `list_tickets` returns at most 100 rows a page; a list without a limit loops up to 500 rows (row H1). */
const PAGE_SIZE = 100;
const MAX_ITEMS = 500;

function ticketEntity(ticketId: ID) {
  return { type: 'ticket', id: ticketId } as const;
}

function assertTicketId(ticketId: ID): void {
  if (!isUuid(ticketId)) throw new NotFoundError('ticket', ticketId);
}

/** The RPC query object: only the keys that are set (`search` is the app's own name for it). */
function toQuery(query: TicketListQuery): Record<string, unknown> {
  const out: Record<string, unknown> = { scope: query.scope };
  if (query.status !== undefined) out.status = query.status;
  if (query.category !== undefined) out.category = query.category;
  if (query.search !== undefined) out.search = query.search;
  return out;
}

/**
 * Supabase implementation of `HelpdeskRepository` (M4a.12). Ticket text never leaves the
 * database's audit metadata; reading another person's ticket as an answerer is audited by SQL.
 */
export function createSupabaseHelpdeskRepository(deps: SupabaseDeps): HelpdeskRepository {
  async function signed<T extends TicketSummary>(tickets: T[]): Promise<T[]> {
    return deps.signer.signPersonRefs(tickets);
  }

  async function page(query: TicketListQuery, limit: number, offset: number) {
    return callRpc(
      deps,
      'list_tickets',
      { p_query: { ...toQuery(query), limit, offset } },
      { contract: ticketListSchema },
    );
  }

  return {
    async list(query) {
      if (query.limit !== undefined) {
        const result = await page(query, query.limit, query.offset ?? 0);
        return signed(result.items as TicketSummary[]);
      }
      const start = query.offset ?? 0;
      const items = await fetchAllPages(
        async ({ offset }) => {
          const result = await page(query, PAGE_SIZE, start + offset);
          return {
            items: result.items,
            total: Math.max(0, result.total - start),
          };
        },
        { pageSize: PAGE_SIZE, maxItems: MAX_ITEMS },
      );
      return signed(items);
    },

    async get(ticketId) {
      assertTicketId(ticketId);
      const view = await callRpc(
        deps,
        'get_ticket',
        { p_ticket_id: ticketId },
        { entity: ticketEntity(ticketId), contract: ticketViewSchema },
      );
      return deps.signer.signPersonRefs(view);
    },

    async create(input) {
      const view = await callRpc(
        deps,
        'create_ticket',
        { p_input: { category: input.category, subject: input.subject, body: input.body } },
        { audited: true, contract: ticketViewSchema },
      );
      return deps.signer.signPersonRefs(view);
    },

    async reply(ticketId, input) {
      assertTicketId(ticketId);
      const view = await callRpc(
        deps,
        'reply_ticket',
        { p_ticket_id: ticketId, p_body: input.body },
        { audited: true, entity: ticketEntity(ticketId), contract: ticketViewSchema },
      );
      return deps.signer.signPersonRefs(view);
    },

    async close(ticketId) {
      assertTicketId(ticketId);
      const view = await callRpc(
        deps,
        'close_ticket',
        { p_ticket_id: ticketId },
        { audited: true, entity: ticketEntity(ticketId), contract: ticketViewSchema },
      );
      return deps.signer.signPersonRefs(view);
    },

    async reopen(ticketId) {
      assertTicketId(ticketId);
      const view = await callRpc(
        deps,
        'reopen_ticket',
        { p_ticket_id: ticketId },
        { audited: true, entity: ticketEntity(ticketId), contract: ticketViewSchema },
      );
      return deps.signer.signPersonRefs(view);
    },

    async queueCounts() {
      const counts = await callRpc(deps, 'queue_counts', {}, { contract: ticketQueueCountsSchema });
      return { open: counts.open, answered: counts.answered };
    },

    /**
     * STUB until the database has the setting (M2g.6). The address is meant to live in a settings
     * row `europe_coordinator_email` read through a granted RPC; `internal.settings` has no grants
     * and no such RPC exists yet, so the adapter answers "not set" and the page hides the button.
     */
    europeCoordinatorEmail() {
      return Promise.resolve(null);
    },
  };
}
