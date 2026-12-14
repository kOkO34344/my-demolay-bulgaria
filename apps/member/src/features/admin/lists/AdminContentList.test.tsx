import { describe, expect, it } from 'vitest';

import { renderWithProviders, screen, within } from '@/test';

import { AdminContentList } from './AdminContentList';

describe('AdminContentList', () => {
  it('shows titles as plain text for a viewer who cannot open the editor', async () => {
    renderWithProviders(<AdminContentList />, {
      grants: { base: 'chapter_secretary', roles: [] },
    });
    const table = await screen.findByRole('table', { name: 'Posts of all chapters' });
    expect(within(table).getAllByRole('row').length).toBeGreaterThan(1);
    expect(screen.queryByRole('link', { name: 'Open content management' })).not.toBeInTheDocument();
    expect(screen.queryAllByRole('link')).toHaveLength(0);
  });
});
