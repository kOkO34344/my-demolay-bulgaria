import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';

import { repositories } from '@/data/registry';
import { idempotent } from '@/data/requestId';
import type {
  ID,
  TicketCreateInput,
  TicketListQuery,
  TicketQueueCounts,
  TicketReplyInput,
  TicketSummary,
  TicketView,
} from '@/domain';

import { queryKeys } from './queryKeys';
import { invalidateDomains, type QueryOptions } from './utils';

/** Tickets of the caller (`mine`) or the answering queue. Key: helpdesk.list(query) */
export function useTickets(query: TicketListQuery, options?: QueryOptions<TicketSummary[]>) {
  return useQuery({
    queryKey: queryKeys.helpdesk.list(query),
    queryFn: () => repositories.helpdesk.list(query),
    placeholderData: (previous) => previous,
    ...options,
  });
}

/**
 * One ticket with its thread. Reading someone else's ticket is audited, so the result stays fresh
 * for a minute and never refetches on focus: the open drawer must not write an entry per refocus.
 * Key: helpdesk.detail(id)
 */
export function useTicket(ticketId: ID | null | undefined, options?: QueryOptions<TicketView>) {
  return useQuery({
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    retry: false,
    ...options,
    queryKey: queryKeys.helpdesk.detail(ticketId ?? ''),
    queryFn: () => repositories.helpdesk.get(ticketId ?? ''),
    enabled: !!ticketId && (options?.enabled ?? true),
  });
}

/** Open and answered tickets in the queue (answerers only). Key: helpdesk.queueCounts() */
export function useTicketQueueCounts(options?: QueryOptions<TicketQueueCounts>) {
  return useQuery({
    queryKey: queryKeys.helpdesk.queueCounts(),
    queryFn: () => repositories.helpdesk.queueCounts(),
    ...options,
  });
}

/**
 * A command returns the refreshed view: it is written to the detail cache, and only the lists and
 * counts are invalidated. Invalidating `detail(id)` would refetch the open drawer and write another
 * `helpdesk.ticket_viewed` audit entry.
 */
async function applyCommandResult(client: QueryClient, view: TicketView): Promise<void> {
  client.setQueryData(queryKeys.helpdesk.detail(view.id), view);
  await Promise.all([
    client.invalidateQueries({ queryKey: queryKeys.helpdesk.lists() }),
    client.invalidateQueries({ queryKey: queryKeys.helpdesk.queueCounts() }),
    invalidateDomains(client, ['notifications', 'audit']),
  ]);
}

export function useCreateTicket() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: TicketCreateInput) => idempotent(() => repositories.helpdesk.create(input)),
    onSuccess: (view) => applyCommandResult(client, view),
  });
}

export function useReplyTicket() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (args: { ticketId: ID; input: TicketReplyInput }) =>
      idempotent(() => repositories.helpdesk.reply(args.ticketId, args.input)),
    onSuccess: (view) => applyCommandResult(client, view),
  });
}

export function useCloseTicket() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (ticketId: ID) => idempotent(() => repositories.helpdesk.close(ticketId)),
    onSuccess: (view) => applyCommandResult(client, view),
  });
}

export function useReopenTicket() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (ticketId: ID) => idempotent(() => repositories.helpdesk.reopen(ticketId)),
    onSuccess: (view) => applyCommandResult(client, view),
  });
}

/**
 * The DeMolay Europe coordinator's address (setting `europe_coordinator_email`), `null` while it is
 * empty. Key: helpdesk.europeCoordinator()
 */
export function useEuropeCoordinatorEmail(options?: QueryOptions<string | null>) {
  return useQuery({
    queryKey: queryKeys.helpdesk.europeCoordinator(),
    queryFn: () => repositories.helpdesk.europeCoordinatorEmail(),
    staleTime: 5 * 60_000,
    ...options,
  });
}
