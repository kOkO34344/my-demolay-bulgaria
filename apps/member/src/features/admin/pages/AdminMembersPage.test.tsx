import { describe, expect, it, vi } from 'vitest';

import { db } from '@/data/store';
import { repositories } from '@/data/registry';
import {
  axeViolations,
  renderWithProviders,
  screen,
  summarizeViolations,
  waitFor,
  within,
} from '@/test';

import { paths } from '@/lib/routes';

import AdminMembersPage from './AdminMembersPage';

function renderPage(route = '/admin/members', lang: 'en' | 'bg' = 'en') {
  return renderWithProviders(<AdminMembersPage />, {
    route,
    path: '/admin/members',
    persona: 'sysadmin',
    lang,
  });
}

async function rows(): Promise<HTMLElement[]> {
  const table = await screen.findByRole('table', { name: 'Members of all chapters' });
  return within(table).getAllByRole('row').slice(1);
}

describe('AdminMembersPage', () => {
  it('lists the seeded members 25 per page and counts per status', async () => {
    const { user } = renderPage();
    const total = db.list('members').length;
    expect(await screen.findByText(`${total} members`)).toBeInTheDocument();
    expect(await rows()).toHaveLength(25);
    const strip = screen.getByRole('list', { name: 'Members by status' });
    expect(await within(strip).findByText(String(total))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Go to next page' }));
    await waitFor(async () => expect(await rows()).toHaveLength(total - 25));
  });

  it('links every row to the member drawer', async () => {
    renderPage();
    const link = await screen.findByRole('link', { name: /Martin Georgiev/ });
    const member = db.list('members').find((m) => m.displayName.en === 'Martin Georgiev');
    expect(link).toHaveAttribute('href', paths.members({ member: member?.userId }));
  });

  it('filters by chapter from the URL and shows the pending verification shortcut', async () => {
    renderPage('/admin/members?chapter=ch-4');
    const expected = db.list('members').filter((m) => m.chapterId === 'ch-4').length;
    expect(await screen.findByText(`${expected} members`)).toBeInTheDocument();
    expect(await rows()).toHaveLength(expected);
    expect(screen.getByRole('link', { name: /Pending verification/ })).toHaveAttribute(
      'href',
      '/verification',
    );
  });

  it('shows the filtered-empty state and clears it', async () => {
    const { user } = renderPage('/admin/members?q=zzzznomatch');
    expect(await screen.findByText('No results')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Clear filters' })[0]!);
    expect(await rows()).toHaveLength(25);
  });

  it('shows an error state with retry', async () => {
    const spy = vi.spyOn(repositories.members, 'list').mockRejectedValue(new Error('boom'));
    renderPage();
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
    spy.mockRestore();
  });

  it('never shows usernames or emails and has no axe violations in both languages', async () => {
    const view = renderPage();
    await rows();
    expect(document.body.textContent).not.toMatch(/@|\.demo/);
    expect(summarizeViolations(await axeViolations(view.container))).toEqual([]);
    view.unmount();
    const bg = renderPage('/admin/members', 'bg');
    expect(await screen.findByRole('table', { name: 'Членове на всички обители' })).toBeVisible();
    expect(summarizeViolations(await axeViolations(bg.container))).toEqual([]);
  });
});
