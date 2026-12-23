import { afterEach, describe, expect, it, vi } from 'vitest';

import { ForbiddenError } from '@/data/errors';
import { createMockMemberRepository } from '@/data/mock/repositories/memberRepository';
import { DIRECTORY_ENTRY_FIELDS } from '@/domain/rules/directory';
import type { DemoPersonaId } from '@/domain';
import { axeViolations, renderWithProviders, screen, summarizeViolations, within } from '@/test';

import MyChapterPage from './MyChapterPage';

afterEach(() => vi.restoreAllMocks());

function renderChapter(persona: DemoPersonaId, route = '/chapter', lang: 'en' | 'bg' = 'en') {
  return renderWithProviders(<MyChapterPage />, { route, path: '/chapter', persona, lang });
}

async function directoryNames(): Promise<string[]> {
  const section = (
    await screen.findByRole('heading', { level: 2, name: /^(Directory|Указател)$/ })
  ).closest('section') as HTMLElement;
  await within(section).findAllByRole('listitem');
  return within(section)
    .getAllByRole('listitem')
    .map((item) => item.textContent ?? '');
}

describe('MyChapterPage as a member', () => {
  it('shows details, meeting info, leaders and the reduced panel, with no switcher', async () => {
    const { container } = renderChapter('active_member');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Sveta Sofia Chapter' }),
    ).toBeVisible();
    expect(await screen.findByText(/second and fourth Saturday/)).toBeVisible();
    const leaders = screen.getByRole('heading', { level: 2, name: 'Leaders' }).closest('section')!;
    expect(within(leaders).getByText('Daniel Iliev')).toBeVisible();
    expect(within(leaders).getByText('Stefan Angelov')).toBeVisible();
    expect(screen.queryByRole('combobox', { name: 'Chapter' })).not.toBeInTheDocument();
    expect(screen.queryByText('Posts awaiting approval')).not.toBeInTheDocument();
    expect(screen.queryByText('Last activity')).not.toBeInTheDocument();
    expect(screen.queryByText('All accounts')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Open roster' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Edit chapter' })).not.toBeInTheDocument();
    expect(container.querySelector('a[href^="mailto:"]')).toBeNull();
  });

  it('lists only opted-in active members, leaders first, with no contact action', async () => {
    const { container } = renderChapter('active_member');
    const names = await directoryNames();
    const text = names.join('\n');
    expect(text).not.toContain('Radoslav Petkov');
    expect(text).not.toContain('Simeon Atanasov');
    expect(text).not.toContain('Lyubomir Nedelchev');
    expect(text).toContain('Plamen Todorov');
    expect(names[0]).toContain('Leader');
    expect(screen.queryByRole('button', { name: /message|contact/i })).not.toBeInTheDocument();
    expect(container.textContent).not.toMatch(/@|\+359|\b0\d{9}\b/);
  });

  it('searches by English and Bulgarian names', async () => {
    const { user } = renderChapter('active_member');
    await directoryNames();
    await user.type(screen.getByRole('searchbox', { name: 'Search the directory' }), 'Iliev');
    expect(await screen.findByText('1 person listed')).toBeVisible();
    await user.clear(screen.getByRole('searchbox', { name: 'Search the directory' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search the directory' }), 'Илиев');
    expect(await screen.findByText('1 person listed')).toBeVisible();
    await user.clear(screen.getByRole('searchbox', { name: 'Search the directory' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search the directory' }), 'zzzz');
    expect(await screen.findByText('No results')).toBeVisible();
  });

  it('does not leak another chapter through ?c=', async () => {
    renderChapter('active_member', '/chapter?c=ch-2');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Sveta Sofia Chapter' }),
    ).toBeVisible();
    expect(screen.queryByText(/Kapitan Petko/)).not.toBeInTheDocument();
  });

  it('renders in Bulgarian', async () => {
    renderChapter('active_member', '/chapter', 'bg');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Обител „Света София“' }),
    ).toBeVisible();
    expect(await screen.findByText(/Всяка втора и четвърта събота/)).toBeVisible();
    expect(screen.getByRole('heading', { level: 2, name: 'Ръководство' })).toBeVisible();
  });

  it('has no axe violations in English and Bulgarian', async () => {
    for (const lang of ['en', 'bg'] as const) {
      const { container, unmount } = renderChapter('active_member', '/chapter', lang);
      await directoryNames();
      expect(summarizeViolations(await axeViolations(container))).toEqual([]);
      unmount();
    }
  });
});

describe('MyChapterPage for other personas', () => {
  it('blocks a parent at the page and at the repository', async () => {
    renderChapter('parent');
    expect(
      await screen.findByRole('heading', { level: 1, name: "You don't have access to this page" }),
    ).toBeVisible();
    await expect(createMockMemberRepository().directory('ch-1')).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it('shows the advisor the full panel and the roster link, but no edit link', async () => {
    renderChapter('chapter_chairman');
    expect(await screen.findByText('Posts awaiting approval')).toBeVisible();
    expect(screen.getByText('Last activity')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Open roster' })).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Edit chapter' })).not.toBeInTheDocument();
  });

  it('shows the treasurer the full panel but no links to the roster or editor', async () => {
    renderChapter('chapter_treasurer');
    expect(await screen.findByText('Posts awaiting approval')).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Open roster' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Edit chapter' })).not.toBeInTheDocument();
  });

  it('gives the coordinator a five-chapter switcher defaulting to the home chapter', async () => {
    const { user, container } = renderChapter('national_coordinator');
    expect(await screen.findByRole('heading', { level: 1, name: /Kapitan Petko/ })).toBeVisible();
    const select = await screen.findByRole('combobox', { name: 'Chapter' });
    await user.click(select);
    expect(await screen.findAllByRole('option')).toHaveLength(5);
    await user.click(screen.getByRole('option', { name: /Anastasia/ }));
    expect(await screen.findByRole('heading', { level: 1, name: /Anastasia/ })).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Open roster' })).not.toBeInTheDocument();
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });

  it('gives the administrator the roster and edit links', async () => {
    renderChapter('sysadmin');
    expect(await screen.findByRole('link', { name: 'Open roster' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Edit chapter' })).toHaveAttribute(
      'href',
      '/admin/chapters',
    );
  });
});

describe('directory entries', () => {
  it('match the whitelist and never carry canContact', () => {
    expect(DIRECTORY_ENTRY_FIELDS).not.toContain('canContact');
  });
});

describe('the "Not signed up yet" tab', () => {
  it('is offered to the chapter chairman and opens from ?tab=signup', async () => {
    renderChapter('chapter_chairman', '/chapter?tab=signup');
    expect(
      await screen.findByRole('tab', { name: 'Not signed up yet', selected: true }),
    ).toBeVisible();
    expect(await screen.findByRole('table', { name: /not signed up/i })).toBeVisible();
  });

  it('is not offered to an ordinary member', async () => {
    renderChapter('active_member', '/chapter?tab=signup');
    await screen.findByRole('heading', { level: 1, name: 'Sveta Sofia Chapter' });
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    expect(screen.queryByText('Not signed up yet')).not.toBeInTheDocument();
  });
});
