import { afterEach, describe, expect, it, vi } from 'vitest';

import { repositories } from '@/data/registry';
import type { EventView } from '@/domain';
import { renderWithProviders, screen } from '@/test';

import { useChapterCounts } from './useChapterCounts';

afterEach(() => vi.restoreAllMocks());

function Probe() {
  const { summary } = useChapterCounts('ch-1', true);
  return <output>{summary ? String(summary.upcomingEventCount) : 'loading'}</output>;
}

describe('useChapterCounts', () => {
  it('counts published upcoming events only, as the database summary does', async () => {
    const event = (id: string, status: EventView['status']) => ({ id, status }) as EventView;
    vi.spyOn(repositories.events, 'list').mockResolvedValue([
      event('ev-a', 'published'),
      event('ev-b', 'cancelled'),
      event('ev-c', 'published'),
    ]);
    renderWithProviders(<Probe />, { persona: 'active_member' });
    expect(await screen.findByText('2')).toBeInTheDocument();
  });
});
