import { describe, expect, it } from 'vitest';

import { db } from '@/data/store';
import { paths } from '@/lib/routes';
import { renderWithProviders, screen } from '@/test';

import { AdminEventsList } from './AdminEventsList';

describe('AdminEventsList', () => {
  it('renders no Edit link for a viewer without event.update, but keeps the detail link', async () => {
    renderWithProviders(<AdminEventsList />, { grants: { base: 'active_member', roles: [] } });
    const event = db
      .list('events')
      .find((e) => e.status === 'published' && e.translations.en?.title);
    const title = event?.translations.en?.title ?? '';
    expect(await screen.findByRole('link', { name: title })).toHaveAttribute(
      'href',
      paths.eventDetail(event?.id ?? ''),
    );
    expect(screen.queryByRole('link', { name: /^Edit / })).not.toBeInTheDocument();
  });
});
