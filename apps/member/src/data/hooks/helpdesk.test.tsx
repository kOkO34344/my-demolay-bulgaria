import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';

import { auditEntries, signInAs } from '@/data/mock/testing';
import { createTestQueryClient } from '@/test/render';

import {
  useCloseTicket,
  useCreateTicket,
  useReopenTicket,
  useReplyTicket,
  useTicket,
  useTicketQueueCounts,
  useTickets,
} from './helpdesk';
import { queryKeys } from './queryKeys';

function setup() {
  const client = createTestQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, wrapper };
}

describe('helpdesk query keys', () => {
  it('nest under the helpdesk domain', () => {
    expect(queryKeys.helpdesk.list({ scope: 'mine' }).slice(0, 3)).toEqual(
      queryKeys.helpdesk.lists(),
    );
    expect(queryKeys.helpdesk.detail('tk-1')).toEqual(['mdb', 'helpdesk', 'detail', 'tk-1']);
    expect(queryKeys.helpdesk.queueCounts()[1]).toBe('helpdesk');
  });
});

describe('helpdesk hooks', () => {
  it('lists, counts and creates tickets', async () => {
    signInAs('sysadmin');
    const { wrapper } = setup();
    const tickets = renderHook(() => useTickets({ scope: 'queue', status: 'open' }), { wrapper });
    const counts = renderHook(() => useTicketQueueCounts(), { wrapper });
    await waitFor(() => expect(tickets.result.current.data).toHaveLength(2));
    await waitFor(() => expect(counts.result.current.data).toEqual({ open: 2, answered: 1 }));

    const create = renderHook(() => useCreateTicket(), { wrapper });
    await act(() =>
      create.result.current.mutateAsync({ category: 'other', subject: 'S', body: 'B' }),
    );
    await waitFor(() => expect(tickets.result.current.data).toHaveLength(3));
    await waitFor(() => expect(counts.result.current.data?.open).toBe(3));
  });

  it('writes one ticket_viewed entry while a staff member reads, replies and closes', async () => {
    signInAs('sysadmin');
    const { client, wrapper } = setup();
    const ticket = renderHook(() => useTicket('tk-parent-link'), { wrapper });
    await waitFor(() => expect(ticket.result.current.data?.messageCount).toBe(1));

    const reply = renderHook(() => useReplyTicket(), { wrapper });
    await act(() =>
      reply.result.current.mutateAsync({ ticketId: 'tk-parent-link', input: { body: 'Done' } }),
    );
    expect(client.getQueryData(queryKeys.helpdesk.detail('tk-parent-link'))).toMatchObject({
      status: 'answered',
      messageCount: 2,
    });
    const close = renderHook(() => useCloseTicket(), { wrapper });
    await act(() => close.result.current.mutateAsync('tk-parent-link'));
    await waitFor(() => expect(ticket.result.current.data?.status).toBe('closed'));
    const reopen = renderHook(() => useReopenTicket(), { wrapper });
    await act(() => reopen.result.current.mutateAsync('tk-parent-link'));
    await waitFor(() => expect(ticket.result.current.data?.status).toBe('open'));

    expect(auditEntries('helpdesk.ticket_viewed')).toHaveLength(1);
    expect(auditEntries('helpdesk.ticket_replied')).toHaveLength(1);
    expect(auditEntries('helpdesk.ticket_closed')).toHaveLength(1);
    expect(auditEntries('helpdesk.ticket_reopened')).toHaveLength(1);
  });
});
