import { describe, expect, it } from 'vitest';

import { createMockEventRepository } from '@/data/mock/repositories/eventRepository';
import { signInAs } from '@/data/mock/testing';
import { db } from '@/data/store';
import type { DemoPersonaId } from '@/domain';
import { axeViolations, renderWithProviders, screen, summarizeViolations, within } from '@/test';

import EventDetailPage from './EventDetailPage';
import EventsPage from './EventsPage';

function renderDetail(eventId: string, persona: DemoPersonaId, lang: 'en' | 'bg' = 'en') {
  return renderWithProviders(<EventDetailPage />, {
    route: `/events/${eventId}`,
    path: '/events/:eventId',
    persona,
    lang,
  });
}

async function actionsOf(title: RegExp) {
  await screen.findByRole('heading', { level: 1, name: title });
  return screen.queryByRole('group', { name: 'Event actions' });
}

describe('EventDetailPage: management actions', () => {
  it('shows the Chairman Edit, Cancel and Attendance on a published event, never Publish', async () => {
    renderDetail('ev-ch1-installation', 'chapter_chairman');
    const group = await screen.findByRole('group', { name: 'Event actions' });
    expect(within(group).getByRole('link', { name: 'Edit' })).toHaveAttribute(
      'href',
      '/events/ev-ch1-installation/edit',
    );
    expect(within(group).getByRole('button', { name: 'Cancel event' })).toBeInTheDocument();
    expect(within(group).getByRole('link', { name: 'Attendance' })).toHaveAttribute(
      'href',
      '/events/ev-ch1-installation/attendance',
    );
    expect(within(group).queryByRole('button', { name: 'Publish' })).not.toBeInTheDocument();
  });

  it('shows the Chairman Edit and Publish on a draft, without Cancel and Attendance', async () => {
    renderDetail('ev-ch1-draft-bazaar', 'chapter_chairman');
    const group = await screen.findByRole('group', { name: 'Event actions' });
    expect(within(group).getByRole('link', { name: 'Edit' })).toBeInTheDocument();
    expect(within(group).getByRole('button', { name: 'Publish' })).toBeInTheDocument();
    expect(within(group).queryByRole('button', { name: 'Cancel event' })).not.toBeInTheDocument();
    expect(within(group).queryByRole('link', { name: 'Attendance' })).not.toBeInTheDocument();
  });

  it('publishes a complete draft from the detail page', async () => {
    const complete = db.get('events', 'ev-ch1-draft-bazaar');
    expect(complete).toBeDefined();
    db.update('events', 'ev-ch1-draft-bazaar', (e) => ({
      ...e,
      translations: {
        en: e.translations.en ?? { title: 'Bazaar', summary: 'S', description: 'D' },
        bg: { title: 'Базар', summary: 'К', description: 'О' },
      },
      location: { ...e.location, name: { en: 'Hall', bg: 'Зала' } },
    }));
    const { user } = renderDetail('ev-ch1-draft-bazaar', 'chapter_chairman');
    await user.click(await screen.findByRole('button', { name: 'Publish' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Publish this event?' });
    await user.click(within(dialog).getByRole('button', { name: 'Publish' }));
    await screen.findByText('Event published.');
    expect(db.get('events', 'ev-ch1-draft-bazaar')?.status).toBe('published');
  });

  it('shows the Secretary the Attendance link but no Edit, Publish or Cancel', async () => {
    renderDetail('ev-ch1-installation', 'chapter_secretary');
    const group = await screen.findByRole('group', { name: 'Event actions' });
    expect(within(group).getByRole('link', { name: 'Attendance' })).toBeInTheDocument();
    expect(within(group).queryByRole('link', { name: 'Edit' })).not.toBeInTheDocument();
    expect(within(group).queryByRole('button')).not.toBeInTheDocument();
  });

  it.each(['active_member', 'parent', 'chapter_treasurer'] as const)(
    'shows %s no management actions',
    async (persona) => {
      renderDetail('ev-ch1-installation', persona);
      expect(await actionsOf(/./)).toBeNull();
      expect(screen.queryByRole('link', { name: 'Edit' })).not.toBeInTheDocument();
    },
  );

  it('lets the Chairman add an organizer note, and refreshes the list', async () => {
    const { user } = renderDetail('ev-ch1-installation', 'chapter_chairman');
    const field = await screen.findByRole('textbox', { name: 'Organizer note' });
    await user.click(field);
    await user.paste('Order the certificates.');
    await user.click(screen.getByRole('button', { name: 'Add note' }));
    expect(await screen.findByText('Note added.')).toBeInTheDocument();
    expect(await screen.findByText('Order the certificates.')).toBeInTheDocument();
    expect(field).toHaveValue('');
  });

  it('shows no note form to a member', async () => {
    renderDetail('ev-ch1-installation', 'active_member');
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('textbox', { name: 'Organizer note' })).not.toBeInTheDocument();
  });

  it('shows the image as a decorative banner and the obligatory day as a link to the calendar', async () => {
    db.update('events', 'ev-ch1-day-of-comfort', (e) => ({
      ...e,
      imageUrl: 'data:image/png;base64,iVBORw0KGgo=',
    }));
    renderDetail('ev-ch1-day-of-comfort', 'active_member');
    const badge = await screen.findByRole('link', { name: 'Obligatory day: Day of Comfort' });
    expect(badge).toHaveAttribute('href', '/events');
    const banner = document.querySelector('img[src^="data:image/png"]');
    expect(banner).toHaveAttribute('alt', '');
  });

  it('shows the Bulgarian name of the obligatory day', async () => {
    renderDetail('ev-ch1-day-of-comfort', 'active_member', 'bg');
    expect(
      await screen.findByRole('link', { name: /Задължителен ден: Ден на комфорта/ }),
    ).toBeInTheDocument();
  });

  it('shows the meeting link only when the API returned it', async () => {
    signInAs('chapter_chairman');
    const events = createMockEventRepository();
    const created = await events.create({
      translations: {
        en: { title: 'Online evening', summary: 'S', description: 'D' },
        bg: { title: 'Онлайн вечер', summary: 'К', description: 'О' },
      },
      scope: 'chapter',
      chapterId: 'ch-1',
      category: 'meeting',
      startsAt: new Date(Date.now() + 5 * 86_400_000).toISOString(),
      endsAt: new Date(Date.now() + 5 * 86_400_000 + 3_600_000).toISOString(),
      location: {
        name: { en: 'Online', bg: 'Онлайн' },
        address: { en: '', bg: '' },
        online: true,
        url: 'https://meet.example.org/evening',
      },
      capacity: null,
      registrationDeadline: null,
      participantVisibility: 'members',
      publish: true,
    });
    const organizer = renderDetail(created.id, 'chapter_chairman');
    expect(
      await screen.findByRole('link', { name: 'https://meet.example.org/evening' }),
    ).toBeInTheDocument();
    organizer.unmount();
    renderDetail(created.id, 'active_member');
    await screen.findByRole('heading', { level: 1, name: 'Online evening' });
    expect(screen.queryByRole('link', { name: /meet\.example\.org/ })).not.toBeInTheDocument();
  });

  it.each(['en', 'bg'] as const)('has no axe violations for the Chairman in %s', async (lang) => {
    const { container } = renderDetail('ev-ch1-installation', 'chapter_chairman', lang);
    await screen.findByRole('group', {
      name: lang === 'en' ? 'Event actions' : 'Действия със събитието',
    });
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });
});

describe('EventsPage: drafts tab and New event', () => {
  function renderList(persona: DemoPersonaId, route = '/events') {
    return renderWithProviders(<EventsPage />, { route, path: '/events', persona });
  }

  it('shows the Chairman the New event button and a Drafts tab with the draft, linked to the editor', async () => {
    const { user } = renderList('chapter_chairman');
    expect(await screen.findByRole('link', { name: 'New event' })).toHaveAttribute(
      'href',
      '/events/new',
    );
    await user.click(await screen.findByRole('radio', { name: 'Drafts' }));
    const link = await screen.findByRole('link', { name: /Christmas|bazaar/i });
    expect(link).toHaveAttribute('href', '/events/ev-ch1-draft-bazaar/edit');
    expect(within(link.closest('article') as HTMLElement).getByText('Draft')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Exam study session' })).not.toBeInTheDocument();
  });

  it('keeps the tab in the URL and reads it on load', async () => {
    renderList('chapter_chairman', '/events?tab=drafts');
    expect(await screen.findByRole('radio', { name: 'Drafts' })).toHaveAttribute(
      'data-state',
      'on',
    );
    expect(await screen.findByRole('link', { name: /bazaar/i })).toBeInTheDocument();
  });

  it('shows an empty Drafts tab to an officer who can edit but has no drafts', async () => {
    renderList('national_coordinator', '/events?tab=drafts');
    expect(await screen.findByRole('radio', { name: 'Drafts' })).toHaveAttribute(
      'data-state',
      'on',
    );
  });

  it.each(['chapter_secretary', 'active_member', 'parent', 'chapter_treasurer'] as const)(
    'gives %s no Drafts tab and no New event button',
    async (persona) => {
      renderList(persona, '/events?tab=drafts');
      expect(await screen.findByRole('radio', { name: 'Upcoming' })).toHaveAttribute(
        'data-state',
        'on',
      );
      expect(screen.queryByRole('radio', { name: 'Drafts' })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'New event' })).not.toBeInTheDocument();
    },
  );
});
