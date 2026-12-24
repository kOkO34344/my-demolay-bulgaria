import { describe, expect, it } from 'vitest';

import { repositories } from '@/data/registry';
import { signInAs } from '@/data/mock/testing';
import type { DemoPersonaId } from '@/domain';
import { renderWithProviders, screen, within } from '@/test';

import EventDetailPage from './EventDetailPage';
import EventsPage from './EventsPage';

const OPEN_ADDED = 'ev-ch1-open-added';
const PLACEHOLDER = 'ev-ch1-placeholder-spring';

function renderList(persona: DemoPersonaId, lang: 'en' | 'bg' = 'en') {
  return renderWithProviders(<EventsPage />, { route: '/events', path: '/events', persona, lang });
}

function renderDetail(eventId: string, persona: DemoPersonaId, lang: 'en' | 'bg' = 'en') {
  return renderWithProviders(<EventDetailPage />, {
    route: `/events/${eventId}`,
    path: '/events/:eventId',
    persona,
    lang,
    routes: [{ path: '/events/:eventId/edit', element: <p>EDIT PAGE</p> }],
  });
}

describe('EventsPage: adding and the badges', () => {
  it('offers Add an event to active members and officers, not to a parent', async () => {
    for (const persona of ['active_member', 'chapter_treasurer'] as const) {
      const { unmount } = renderList(persona);
      expect(await screen.findByRole('link', { name: 'Add an event' })).toHaveAttribute(
        'href',
        '/events/add',
      );
      unmount();
    }
    renderList('parent');
    await screen.findByRole('link', { name: 'Friendly football game' });
    expect(screen.queryByRole('link', { name: 'Add an event' })).not.toBeInTheDocument();
  });

  it('marks a member-added event and a placeholder, in text, for everybody', async () => {
    renderList('parent');
    const added = (await screen.findByRole('link', { name: 'Friendly football game' })).closest(
      'article',
    ) as HTMLElement;
    expect(within(added).getByText('Added by a member')).toBeInTheDocument();
    const placeholder = (
      await screen.findByRole('link', { name: 'Пролетна среща на обителта' })
    ).closest('article') as HTMLElement;
    expect(within(placeholder).getByText('Details to be confirmed')).toBeInTheDocument();
    expect(within(placeholder).queryByText('Added by a member')).not.toBeInTheDocument();
  });

  it('never shows the minor creator’s name to an ordinary member (DOM and response)', async () => {
    renderList('chapter_treasurer');
    await screen.findByRole('link', { name: 'Friendly football game' });
    expect(document.body.textContent).not.toMatch(/Martin|Georgiev|Мартин|Георгиев/);
    signInAs('chapter_treasurer');
    const response = await repositories.events.list({ when: 'upcoming' });
    expect(JSON.stringify(response)).not.toMatch(/Martin|Georgiev|Мартин|Георгиев/);
    expect(response.find((e) => e.id === OPEN_ADDED)).toMatchObject({
      organizer: null,
      organizerId: null,
      createdBy: null,
    });
  });

  it('badges read in Bulgarian', async () => {
    renderList('parent', 'bg');
    expect(await screen.findAllByText('Добавено от член')).not.toHaveLength(0);
    expect(screen.getAllByText('Подробностите предстоят')).not.toHaveLength(0);
  });
});

describe('EventDetailPage: creator controls and placeholders', () => {
  it('gives the creator Edit and Cancel event on their own event, and shows their name only to them', async () => {
    renderDetail(OPEN_ADDED, 'active_member');
    expect(await screen.findByRole('link', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel event' })).toBeInTheDocument();
    expect(screen.getByText('Added by a member')).toBeInTheDocument();
    expect(screen.getByText(/Martin Georgiev/)).toBeInTheDocument();
  });

  it('gives an ordinary member no controls and no organizer, and a manager the controls and the name', async () => {
    const other = renderDetail(OPEN_ADDED, 'chapter_treasurer');
    await screen.findByRole('heading', { level: 1, name: 'Friendly football game' });
    expect(screen.queryByRole('link', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel event' })).not.toBeInTheDocument();
    expect(screen.queryByText('Organizer')).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/Martin|Georgiev/);
    other.unmount();
    renderDetail(OPEN_ADDED, 'chapter_chairman');
    expect(await screen.findByRole('link', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel event' })).toBeInTheDocument();
    expect(screen.getByText(/Martin Georgiev/)).toBeInTheDocument();
  });

  it('the Secretary gets neither control on a member’s event', async () => {
    renderDetail(OPEN_ADDED, 'chapter_secretary');
    await screen.findByRole('heading', { level: 1, name: 'Friendly football game' });
    expect(screen.queryByRole('link', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel event' })).not.toBeInTheDocument();
  });

  it('shows “Details to be confirmed” to everybody and the Complete link only to those who may fill', async () => {
    const holder = renderDetail(PLACEHOLDER, 'chapter_secretary');
    expect(await screen.findByRole('link', { name: 'Complete this event' })).toHaveAttribute(
      'href',
      `/events/fill?e=${PLACEHOLDER}`,
    );
    expect(screen.getAllByText('Details to be confirmed').length).toBeGreaterThan(0);
    holder.unmount();
    renderDetail(PLACEHOLDER, 'parent');
    expect((await screen.findAllByText('Details to be confirmed')).length).toBeGreaterThan(0);
    expect(screen.queryByRole('link', { name: 'Complete this event' })).not.toBeInTheDocument();
  });
});
