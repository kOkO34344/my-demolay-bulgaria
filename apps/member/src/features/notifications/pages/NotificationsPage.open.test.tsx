import { describe, expect, it } from 'vitest';

import { repositories } from '@/data/registry';
import { signInAs } from '@/data/mock/testing';
import type { DemoPersonaId } from '@/domain';
import { renderWithProviders, screen, within } from '@/test';

import NotificationsPage from './NotificationsPage';

function renderPage(persona: DemoPersonaId) {
  return renderWithProviders(<NotificationsPage />, {
    route: '/notifications',
    path: '/notifications',
    persona,
    routes: [{ path: '/events/:eventId', element: <p>event detail page</p> }],
  });
}

async function memberAddsAnEvent() {
  signInAs('active_member');
  const start = new Date(Date.now() + 5 * 86_400_000).toISOString();
  return repositories.events.addEvent({
    translations: { en: { title: 'Secret title of a member event', summary: '', description: '' } },
    scope: 'chapter',
    chapterId: 'ch-1',
    category: 'social',
    startsAt: start,
    endsAt: new Date(Date.parse(start) + 7_200_000).toISOString(),
    location: { name: { en: '', bg: '' }, address: { en: '', bg: '' }, online: false, url: null },
    capacity: null,
    registrationDeadline: null,
    participantVisibility: 'organizers',
  });
}

describe('NotificationsPage: member-added events and placeholders (M2i)', () => {
  it('shows the officer the new text and a link, with no title and no name', async () => {
    const added = await memberAddsAnEvent();
    renderPage('chapter_secretary');
    const list = await screen.findByRole('list', { name: 'Your notifications' });
    const item = within(list)
      .getAllByRole('listitem')
      .find((li) => /A new event was added/.test(li.textContent ?? ''));
    expect(item).toBeTruthy();
    expect(item).toHaveTextContent(
      "A new event was added to your chapter's calendar. Open it to take a look.",
    );
    expect(item?.textContent).not.toMatch(/Secret title|Martin|Georgiev/);
    expect(within(item as HTMLElement).getByRole('link')).toHaveAttribute(
      'href',
      `/events/${added.id}`,
    );
  });

  it('tells nobody else: the member’s own page and the treasurer’s page have no such row', async () => {
    await memberAddsAnEvent();
    const own = renderPage('active_member');
    await screen.findByRole('list', { name: 'Your notifications' });
    expect(screen.queryByText(/A new event was added/)).not.toBeInTheDocument();
    own.unmount();
    renderPage('chapter_treasurer');
    await screen.findByRole('heading', { level: 1 });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(screen.queryByText(/A new event was added/)).not.toBeInTheDocument();
  });

  it('counts the placeholders to complete for those who may, not in the badge', async () => {
    renderPage('chapter_chairman');
    expect(await screen.findByText('Your chapter has 2 events to complete.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the list' })).toHaveAttribute(
      'href',
      '/events/fill',
    );
  });

  it('shows no such count to a member', async () => {
    renderPage('active_member');
    await screen.findByRole('list', { name: 'Your notifications' });
    expect(screen.queryByText(/events to complete/)).not.toBeInTheDocument();
  });
});
