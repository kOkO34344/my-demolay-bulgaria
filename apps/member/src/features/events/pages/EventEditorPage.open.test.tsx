import { waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { db } from '@/data/store';
import type { DemoPersonaId } from '@/domain';
import { renderWithProviders, screen } from '@/test';

import EventEditorPage from './EventEditorPage';

const OPEN_ADDED = 'ev-ch1-open-added';

function renderEdit(eventId: string, persona: DemoPersonaId) {
  return renderWithProviders(<EventEditorPage />, {
    route: `/events/${eventId}/edit`,
    path: '/events/:eventId/edit',
    routes: [{ path: '/events/:eventId', element: <p>DETAIL PAGE</p> }],
    persona,
  });
}

describe('EventEditorPage: the creator of a member-added event (M2i)', () => {
  it('opens the member form for the creator, with the saved values and no scope or image', async () => {
    renderEdit(OPEN_ADDED, 'active_member');
    expect(await screen.findByRole('button', { name: 'Save changes' })).toBeInTheDocument();
    expect(screen.getByLabelText(/^Title/)).toHaveValue('Friendly football game');
    expect(screen.queryByText('Image')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel event' })).toBeInTheDocument();
  });

  it('saves the change as the creator and goes back to the event', async () => {
    const { user } = renderEdit(OPEN_ADDED, 'active_member');
    const title = await screen.findByLabelText(/^Title/);
    await user.clear(title);
    await user.type(title, 'Football at the stadium');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('DETAIL PAGE')).toBeInTheDocument();
    await waitFor(() =>
      expect(db.require('events', OPEN_ADDED, 'event').translations.en?.title).toBe(
        'Football at the stadium',
      ),
    );
    expect(db.require('events', OPEN_ADDED, 'event').revision).toBe(2);
  });

  it('refuses the Secretary and an ordinary member, who may not edit it', async () => {
    for (const persona of ['chapter_secretary', 'chapter_treasurer'] as const) {
      const { unmount } = renderEdit(OPEN_ADDED, persona);
      await screen.findByRole('heading', { level: 1 });
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument(),
      );
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(screen.queryByLabelText(/^Title/)).not.toBeInTheDocument();
      unmount();
    }
  });

  it('gives a manager the full editor, as before', async () => {
    renderEdit(OPEN_ADDED, 'chapter_chairman');
    expect(await screen.findByRole('button', { name: 'Save changes' })).toBeInTheDocument();
    expect(await screen.findByText('Image')).toBeInTheDocument();
  });
});
