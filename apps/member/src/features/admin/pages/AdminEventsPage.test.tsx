import { describe, expect, it, vi } from 'vitest';

import { repositories } from '@/data/registry';
import { db } from '@/data/store';
import { paths } from '@/lib/routes';
import { axeViolations, renderWithProviders, screen, summarizeViolations, within } from '@/test';

import AdminEventsPage from './AdminEventsPage';

function renderPage(route = '/admin/events', lang: 'en' | 'bg' = 'en') {
  return renderWithProviders(<AdminEventsPage />, {
    route,
    path: '/admin/events',
    persona: 'sysadmin',
    lang,
  });
}

async function rows(): Promise<HTMLElement[]> {
  const table = await screen.findByRole('table', { name: 'Events of all chapters' });
  return within(table).getAllByRole('row').slice(1);
}

describe('AdminEventsPage', () => {
  it('lists every event including drafts and cancelled ones', async () => {
    renderPage();
    const total = db.list('events').length;
    expect(await screen.findByText(`${total} events`)).toBeInTheDocument();
    expect(await rows()).toHaveLength(total);
    expect(db.list('events').some((e) => e.status === 'draft')).toBe(true);
  });

  it('links the title to the detail and offers an Edit link to the editor', async () => {
    renderPage();
    const event = db
      .list('events')
      .find((e) => e.status === 'published' && e.translations.en?.title);
    const title = event?.translations.en?.title ?? '';
    expect(await screen.findByRole('link', { name: title })).toHaveAttribute(
      'href',
      paths.eventDetail(event?.id ?? ''),
    );
    expect(screen.getByRole('link', { name: `Edit ${title}` })).toHaveAttribute(
      'href',
      paths.eventEdit(event?.id ?? ''),
    );
  });

  it('filters by status and shows the filtered-empty state', async () => {
    const cancelled = db.list('events').filter((e) => e.status === 'cancelled').length;
    const view = renderPage('/admin/events?status=cancelled');
    expect(await rows()).toHaveLength(cancelled);
    view.unmount();
    renderPage('/admin/events?q=zzzznomatch');
    expect(await screen.findByText('No results')).toBeInTheDocument();
  });

  it('shows an error state with retry', async () => {
    const spy = vi.spyOn(repositories.events, 'list').mockRejectedValue(new Error('boom'));
    renderPage();
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
    spy.mockRestore();
  });

  it('has no axe violations in English and Bulgarian', async () => {
    const view = renderPage();
    await rows();
    expect(summarizeViolations(await axeViolations(view.container))).toEqual([]);
    view.unmount();
    const bg = renderPage('/admin/events', 'bg');
    expect(await screen.findByRole('table', { name: 'Събития от всички обители' })).toBeVisible();
    expect(summarizeViolations(await axeViolations(bg.container))).toEqual([]);
  });
});
