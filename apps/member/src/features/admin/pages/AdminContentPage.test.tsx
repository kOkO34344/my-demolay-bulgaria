import { describe, expect, it, vi } from 'vitest';

import { repositories } from '@/data/registry';
import { db } from '@/data/store';
import { paths } from '@/lib/routes';
import { axeViolations, renderWithProviders, screen, summarizeViolations, within } from '@/test';

import AdminContentPage from './AdminContentPage';

function renderPage(route = '/admin/content', lang: 'en' | 'bg' = 'en') {
  return renderWithProviders(<AdminContentPage />, {
    route,
    path: '/admin/content',
    persona: 'sysadmin',
    lang,
  });
}

async function rows(): Promise<HTMLElement[]> {
  const table = await screen.findByRole('table', { name: 'Posts of all chapters' });
  return within(table).getAllByRole('row').slice(1);
}

describe('AdminContentPage', () => {
  it('lists posts of every status and chapter with a result count', async () => {
    renderPage();
    const total = db.list('announcements').length;
    expect(await screen.findByText(`${total} posts`)).toBeInTheDocument();
    expect(await rows()).toHaveLength(total);
  });

  it('links a title to its editor and to content management', async () => {
    renderPage();
    const post = db.list('announcements').find((p) => p.translations.en?.title);
    const link = await screen.findByRole('link', { name: post?.translations.en?.title ?? '' });
    expect(link).toHaveAttribute('href', paths.contentEdit(post?.id ?? ''));
    expect(screen.getByRole('link', { name: 'Open content management' })).toHaveAttribute(
      'href',
      paths.content(),
    );
  });

  it('filters by status from the URL and shows the filtered-empty state', async () => {
    const drafts = db.list('announcements').filter((p) => p.status === 'draft').length;
    const view = renderPage('/admin/content?status=draft');
    expect(await rows()).toHaveLength(drafts);
    view.unmount();
    renderPage('/admin/content?q=zzzznomatch');
    expect(await screen.findByText('No results')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Clear filters' }).length).toBeGreaterThan(0);
  });

  it('shows an error state with retry', async () => {
    const spy = vi.spyOn(repositories.posts, 'listManaged').mockRejectedValue(new Error('boom'));
    renderPage();
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
    spy.mockRestore();
  });

  it('has no axe violations in English and Bulgarian', async () => {
    const view = renderPage();
    await rows();
    expect(summarizeViolations(await axeViolations(view.container))).toEqual([]);
    view.unmount();
    const bg = renderPage('/admin/content', 'bg');
    expect(
      await screen.findByRole('table', { name: 'Публикации от всички обители' }),
    ).toBeVisible();
    expect(summarizeViolations(await axeViolations(bg.container))).toEqual([]);
  });
});
