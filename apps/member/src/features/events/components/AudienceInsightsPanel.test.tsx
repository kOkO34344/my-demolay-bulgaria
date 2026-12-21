import { describe, expect, it } from 'vitest';

import { db } from '@/data/store';
import { axeViolations, renderWithProviders, screen, summarizeViolations } from '@/test';

import { AudienceInsightsPanel } from './AudienceInsightsPanel';

function renderPanel(persona: 'chapter_chairman' | 'national_coordinator' = 'chapter_chairman') {
  return renderWithProviders(<AudienceInsightsPanel />, {
    route: '/events',
    path: '/events',
    persona,
  });
}

describe('AudienceInsightsPanel', () => {
  it('shows the totals of a chapter that is large enough', async () => {
    renderPanel();
    expect(await screen.findByText(/Your audience: /)).toBeInTheDocument();
    expect(screen.queryByText('Too few responses to show')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Top interests' })).toBeInTheDocument();
  });

  it('shows no numbers for a chapter below the minimum group size (logic bug 7)', async () => {
    // Leave the chairman's chapter with three active members: below k = 5.
    const others = db
      .list('members')
      .filter((m) => m.chapterId === 'ch-1' && m.memberType !== 'parent')
      .filter((m) => m.userId !== 'u-advisor')
      .filter((m) => db.get('users', m.userId)?.status === 'active');
    for (const member of others.slice(2)) {
      db.update('users', member.userId, { status: 'suspended' }, 'user');
    }
    const { container } = renderPanel();
    expect(await screen.findByText(/Your audience: /)).toBeInTheDocument();
    const status = await screen.findByRole('status');
    expect(status).toHaveTextContent('Too few responses to show');
    expect(
      screen.queryByRole('heading', { level: 3, name: 'Top interests' }),
    ).not.toBeInTheDocument();
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });
});
