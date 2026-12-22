import { afterEach, describe, expect, it, vi } from 'vitest';

import { ConflictError } from '@/data/errors';
import { repositories } from '@/data/registry';
import type { EventView } from '@/domain';
import { renderWithProviders, screen, waitFor } from '@/test';

import { useRsvp } from './events';
import { queryKeys } from './queryKeys';

afterEach(() => vi.restoreAllMocks());

const EVENT_ID = 'ev-test';
const cached = (myRsvp: EventView['myRsvp']) => ({ id: EVENT_ID, myRsvp }) as EventView;

function Probe() {
  const rsvp = useRsvp();
  return (
    <div>
      <button type="button" onClick={() => rsvp.mutate({ eventId: EVENT_ID, status: 'going' })}>
        reply
      </button>
      <p data-testid="error">{rsvp.error instanceof ConflictError ? rsvp.error.messageKey : ''}</p>
    </div>
  );
}

describe('useRsvp', () => {
  it('rolls the optimistic reply back on a conflict, keeps the message and refetches events', async () => {
    vi.spyOn(repositories.events, 'rsvp').mockRejectedValue(
      new ConflictError('messages.errors.eventFull'),
    );
    const { user, queryClient } = renderWithProviders(<Probe />);
    queryClient.setQueryData(queryKeys.events.detail(EVENT_ID), cached(null));
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');

    await user.click(screen.getByRole('button', { name: 'reply' }));

    await waitFor(() =>
      expect(screen.getByTestId('error')).toHaveTextContent('messages.errors.eventFull'),
    );
    expect(
      queryClient.getQueryData<EventView>(queryKeys.events.detail(EVENT_ID))?.myRsvp,
    ).toBeNull();
    await waitFor(() => expect(invalidate).toHaveBeenCalled());
    const keys = invalidate.mock.calls.map((call) => JSON.stringify(call[0]?.queryKey ?? []));
    expect(keys.some((key) => key.includes('events'))).toBe(true);
  });
});
