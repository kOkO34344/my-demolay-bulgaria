import { describe, expect, it, vi } from 'vitest';

import type { TicketSummary } from '@/domain';
import { axeViolations, renderWithProviders, screen, summarizeViolations } from '@/test';

import { TicketList } from './TicketList';

const ticket = (over: Partial<TicketSummary>): TicketSummary => ({
  id: 'tk-1',
  category: 'data',
  subject: 'Where is my profile',
  status: 'answered',
  requester: {
    id: 'u-member',
    displayName: { en: 'Ivan Petrov', bg: 'Иван Петров' },
    avatarUrl: null,
  },
  chapterId: 'ch-1',
  messageCount: 2,
  lastSide: 'staff',
  createdAt: '2026-01-01T10:00:00.000Z',
  updatedAt: '2026-01-02T10:00:00.000Z',
  closedAt: null,
  ...over,
});

const base = {
  isLoading: false,
  error: null,
  onRetry: () => undefined,
  filtersActive: false,
  onClearFilters: () => undefined,
  onOpen: () => undefined,
};

describe('TicketList', () => {
  it('shows the your-turn cue on the own list and the requester in the queue', async () => {
    const own = renderWithProviders(<TicketList {...base} scope="mine" tickets={[ticket({})]} />);
    expect(screen.getByText('Answered, your turn')).toBeInTheDocument();
    expect(screen.queryByText('Ivan Petrov')).not.toBeInTheDocument();
    own.unmount();

    const queue = renderWithProviders(
      <TicketList {...base} scope="queue" tickets={[ticket({ status: 'open' })]} />,
    );
    expect(screen.getByText('Ivan Petrov')).toBeInTheDocument();
    expect(await screen.findByText('Sveta Sofia Chapter')).toBeInTheDocument();
    expect(screen.queryByText('Answered, your turn')).not.toBeInTheDocument();
    expect(summarizeViolations(await axeViolations(queue.container))).toEqual([]);
  });

  it('opens a ticket from the row button', async () => {
    const onOpen = vi.fn();
    const { user } = renderWithProviders(
      <TicketList {...base} scope="mine" tickets={[ticket({})]} onOpen={onOpen} />,
    );
    await user.click(screen.getByRole('button', { name: 'Where is my profile' }));
    expect(onOpen).toHaveBeenCalledWith('tk-1');
  });

  it('shows the three empty states and the error state', async () => {
    const view = renderWithProviders(<TicketList {...base} scope="mine" tickets={[]} />);
    expect(screen.getByText('You have not asked for help yet')).toBeInTheDocument();
    view.unmount();
    const queue = renderWithProviders(<TicketList {...base} scope="queue" tickets={[]} />);
    expect(screen.getByText('The queue is empty')).toBeInTheDocument();
    queue.unmount();
    const filtered = renderWithProviders(
      <TicketList {...base} scope="queue" tickets={[]} filtersActive />,
    );
    expect(screen.getByText('No tickets match')).toBeInTheDocument();
    filtered.unmount();
    renderWithProviders(
      <TicketList {...base} scope="mine" tickets={undefined} error={new Error('x')} />,
    );
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});
