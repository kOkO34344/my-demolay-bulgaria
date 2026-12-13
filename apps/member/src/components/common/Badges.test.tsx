import { describe, expect, it } from 'vitest';

import { TICKET_STATUSES } from '@/domain';
import { axeViolations, renderWithProviders, screen, summarizeViolations } from '@/test';

import { StatusBadge } from './Badges';

describe('StatusBadge kind="ticket"', () => {
  it('shows icon and text for every ticket status', async () => {
    const { container } = renderWithProviders(
      <ul>
        {TICKET_STATUSES.map((status) => (
          <li key={status}>
            <StatusBadge kind="ticket" status={status} />
          </li>
        ))}
      </ul>,
    );
    for (const label of ['Open', 'Answered', 'Closed']) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
    expect(container.querySelectorAll('svg[aria-hidden="true"]')).toHaveLength(3);
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });

  it('is translated', () => {
    renderWithProviders(<StatusBadge kind="ticket" status="answered" />, { lang: 'bg' });
    expect(screen.getByText('Отговорена')).toBeInTheDocument();
  });
});
