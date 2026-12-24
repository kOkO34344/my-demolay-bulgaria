import { describe, expect, it } from 'vitest';

import { renderWithProviders, screen } from '@/test';

import HomePage from './HomePage';

describe('HomePage: the placeholder card (M2i)', () => {
  it('shows the card above the other cards to an officer who may complete placeholders', async () => {
    renderWithProviders(<HomePage />, { persona: 'chapter_secretary' });
    const card = await screen.findByRole('heading', {
      level: 2,
      name: 'Your chapter has 2 events to complete',
    });
    const keyDates = await screen.findByRole('region', { name: 'Key dates' });
    expect(card.compareDocumentPosition(keyDates) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows no card to a member or a parent', async () => {
    for (const persona of ['active_member', 'parent'] as const) {
      const { unmount } = renderWithProviders(<HomePage />, { persona });
      await screen.findByRole('region', { name: 'Key dates' });
      expect(screen.queryByText(/events to complete/)).not.toBeInTheDocument();
      unmount();
    }
  });
});
