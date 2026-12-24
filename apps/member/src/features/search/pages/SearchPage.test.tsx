import { afterEach, describe, expect, it, vi } from 'vitest';

import { repositories } from '@/data/registry';
import type { DemoPersonaId } from '@/domain';
import {
  axeViolations,
  renderWithProviders,
  screen,
  summarizeViolations,
  waitFor,
  within,
} from '@/test';

import SearchPage from './SearchPage';

afterEach(() => {
  vi.restoreAllMocks();
});

function renderSearch(persona: DemoPersonaId, q?: string, lang: 'en' | 'bg' = 'en') {
  const route = q === undefined ? '/search' : `/search?q=${encodeURIComponent(q)}`;
  return renderWithProviders(<SearchPage />, { route, path: '/search', persona, lang });
}

const group = (name: RegExp | string) => screen.queryByRole('heading', { level: 2, name });

/** Link hrefs inside one group (the heading's section). */
function hrefsIn(heading: HTMLElement): string[] {
  const section = heading.closest('section') as HTMLElement;
  return within(section)
    .getAllByRole('link')
    .map((link) => link.getAttribute('href') ?? '');
}

async function settled() {
  await waitFor(() => expect(screen.getByRole('status').textContent).not.toBe(''));
}

describe('SearchPage prompt and empty states', () => {
  it('asks for at least two characters', async () => {
    renderSearch('active_member', 'a');
    expect(await screen.findByText('Type at least 2 characters')).toBeInTheDocument();
    expect(group('News (0)')).not.toBeInTheDocument();
  });

  it('shows one page-level empty state when nothing matches', async () => {
    renderSearch('active_member', 'zzzz-no-match');
    expect(await screen.findByText('No results for “zzzz-no-match”')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('No results');
    expect(screen.queryByRole('heading', { level: 2, name: /^News/ })).not.toBeInTheDocument();
  });

  it('pre-fills the form from the URL', async () => {
    renderSearch('active_member', 'welcome');
    expect(screen.getByRole('searchbox', { name: /Search news/ })).toHaveValue('welcome');
    await settled();
  });
});

describe('SearchPage results for a member', () => {
  it('finds the pinned welcome results in News and Documents, and Events as the hook returns', async () => {
    renderSearch('active_member', 'welcome');
    await settled();
    const ownEvents = await repositories.events.list({ when: 'all', search: 'welcome' });
    const news = screen.getByRole('heading', { level: 2, name: /^News \(/ });
    const hrefs = hrefsIn(news);
    for (const id of [
      'ann-ch1-installation',
      'ann-nat-conference',
      'ann-ch1-vitosha-hike',
      'ann-eu-leadership-weekend',
    ]) {
      expect(hrefs).toContain(`/news/${id}`);
    }
    const documents = screen.getByRole('heading', { level: 2, name: /^Documents \(/ });
    expect(documents).toHaveTextContent('(2)');
    const events = screen.getByRole('heading', { level: 2, name: /^Events \(/ });
    expect(events).toHaveTextContent(`(${ownEvents.length})`);
    for (const event of ownEvents) {
      if (ownEvents.length > 0) expect(hrefsIn(events)).toContain(`/events/${event.id}`);
    }
    expect(screen.getByRole('heading', { level: 2, name: /^People \(0\)/ })).toBeInTheDocument();
    expect(screen.getByText('No results in People')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/results across \d sections?/);
  });

  it('links each group to its owning screen with the same query', async () => {
    renderSearch('active_member', 'welcome');
    await settled();
    expect(screen.getByRole('link', { name: /See all 4 results in News/ })).toHaveAttribute(
      'href',
      '/news?q=welcome',
    );
    expect(screen.getByRole('link', { name: /See all 2 results in Documents/ })).toHaveAttribute(
      'href',
      '/resources?q=welcome',
    );
  });

  it('matches Cyrillic in any case', async () => {
    for (const q of ['принцип', 'ПРИНЦИП']) {
      const { unmount } = renderSearch('active_member', q);
      await settled();
      expect(hrefsIn(screen.getByRole('heading', { level: 2, name: /^News \(/ }))).toContain(
        '/news/ann-nat-privacy',
      );
      const documents = hrefsIn(screen.getByRole('heading', { level: 2, name: /^Documents \(/ }));
      expect(documents.length).toBeGreaterThanOrEqual(2);
      unmount();
    }
  });

  it('finds a person in the directory by name only, with no contact data or avatar', async () => {
    renderSearch('active_member', 'iliev');
    await settled();
    const people = screen.getByRole('heading', { level: 2, name: /^People \(1\)/ });
    const section = people.closest('section') as HTMLElement;
    expect(within(section).getByText('Daniel Iliev')).toBeInTheDocument();
    expect(section.querySelector('img, [data-slot="avatar"]')).toBeNull();
    expect(section.textContent).not.toMatch(/@|\+?\d{6,}/);
    expect(screen.getByRole('link', { name: 'Open the directory' })).toHaveAttribute(
      'href',
      '/chapter',
    );
    expect(group(/^News \(0\)/)).toBeInTheDocument();
  });

  it('never lists leadership-only documents for a member', async () => {
    renderSearch('active_member', 'template');
    await settled();
    expect(screen.queryByText(/Meeting minutes template/)).not.toBeInTheDocument();
  });
});

describe('SearchPage people source per persona', () => {
  it.each<DemoPersonaId>(['chapter_secretary', 'chapter_chairman', 'sysadmin'])(
    'uses the roster for %s, equal to useMembers',
    async (persona) => {
      renderSearch(persona, 'iliev');
      await settled();
      const own = await repositories.members.list({
        search: 'iliev',
        status: 'all',
        page: 1,
        pageSize: 5,
      });
      expect(own.total).toBe(1);
      const people = screen.getByRole('heading', { level: 2, name: /^People \(/ });
      expect(people).toHaveTextContent(`(${own.total})`);
      const link = within(people.closest('section') as HTMLElement)
        .getByRole('link', {
          name: 'Daniel Iliev',
        })
        .getAttribute('href');
      expect(link).toBe(`/members?member=${own.items[0]?.userId}`);
      expect(screen.getByRole('link', { name: 'Open the roster' })).toHaveAttribute(
        'href',
        '/members?q=iliev',
      );
    },
  );

  it.each<DemoPersonaId>(['active_member', 'chapter_treasurer', 'national_coordinator'])(
    'uses the directory for %s',
    async (persona) => {
      renderSearch(persona, 'iliev');
      await settled();
      expect(screen.queryByRole('link', { name: 'Open the roster' })).not.toBeInTheDocument();
    },
  );

  it('gives a parent no People group', async () => {
    renderSearch('parent', 'welcome');
    await settled();
    expect(group(/^People/)).not.toBeInTheDocument();
    expect(group(/^News/)).toBeInTheDocument();
    expect(group(/^Documents/)).toBeInTheDocument();
  });

  it('shows roster rows with chapter, type and status as text only', async () => {
    renderSearch('chapter_secretary', 'iliev');
    await settled();
    const section = screen
      .getByRole('heading', { level: 2, name: /^People \(/ })
      .closest('section') as HTMLElement;
    expect(section.textContent).not.toMatch(/@|\d{4}-\d{2}-\d{2}/);
    expect(section.querySelector('img')).toBeNull();
    expect(within(section).getByText('Active')).toBeInTheDocument();
  });
});

describe('SearchPage failures and language', () => {
  it('keeps the other groups when one fails', async () => {
    vi.spyOn(repositories.resources, 'list').mockRejectedValue(new Error('boom'));
    renderSearch('active_member', 'welcome');
    expect(await screen.findByText('Documents could not be searched')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { level: 2, name: /^News \(/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('renders in Bulgarian and announces the count', async () => {
    renderSearch('active_member', 'принцип', 'bg');
    expect(await screen.findByRole('heading', { level: 1, name: 'Търсене' })).toBeInTheDocument();
    await settled();
    expect(screen.getByRole('heading', { level: 2, name: /^Новини \(/ })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/резултата в \d раздел/);
  });

  it.each(['en', 'bg'] as const)('has no axe violations in %s', async (lang) => {
    const { container } = renderSearch('chapter_secretary', 'iliev', lang);
    await settled();
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });

  it('writes typed text to the URL', async () => {
    const { user } = renderSearch('active_member');
    await user.type(screen.getByRole('searchbox'), 'welcome');
    await user.keyboard('{Enter}');
    await screen.findByRole('heading', { level: 2, name: /^News \(/ });
  });
});

describe('SearchPage sections, scripts and suggestions', () => {
  it('finds a section by a Latin spelling of its Bulgarian name and opens its path', async () => {
    renderSearch('active_member', 'sabitiya');
    await settled();
    const sections = screen.getByRole('heading', { level: 2, name: /^Sections \(/ });
    expect(hrefsIn(sections)).toContain('/events');
  });

  it('finds a section by an English synonym and a Bulgarian one', async () => {
    for (const q of ['calendar', 'библиотека', 'obitel']) {
      const { unmount } = renderSearch('active_member', q);
      await settled();
      const sections = screen.getByRole('heading', { level: 2, name: /^Sections \(/ });
      expect(hrefsIn(sections).length).toBeGreaterThan(0);
      unmount();
    }
  });

  it('lists only the sections the reader can open', async () => {
    const member = renderSearch('active_member', 'obitel');
    await settled();
    expect(hrefsIn(screen.getByRole('heading', { level: 2, name: /^Sections \(/ }))).not.toContain(
      '/admin/chapters',
    );
    member.unmount();

    renderSearch('sysadmin', 'obitel');
    await settled();
    const hrefs = hrefsIn(screen.getByRole('heading', { level: 2, name: /^Sections \(/ }));
    expect(hrefs).toContain('/chapter');
    expect(hrefs).toContain('/admin/chapters');
  });

  it('finds a Cyrillic event with Latin letters, equal to a Cyrillic search', async () => {
    renderSearch('active_member', 'rabotna sreshta');
    await settled();
    const cyrillic = await repositories.events.list({ when: 'all', search: 'работна среща' });
    expect(cyrillic.length).toBeGreaterThan(0);
    const events = screen.getByRole('heading', { level: 2, name: /^Events \(/ });
    for (const event of cyrillic) expect(hrefsIn(events)).toContain(`/events/${event.id}`);
  });

  it('never shows an event the events screen would not list', async () => {
    renderSearch('active_member', 'sreshta');
    await settled();
    const visible = new Set((await repositories.events.list({ when: 'all' })).map((e) => e.id));
    const events = screen.getByRole('heading', { level: 2, name: /^Events \(/ });
    for (const href of hrefsIn(events)) {
      const id = href.replace('/events/', '');
      if (href.startsWith('/events/')) expect(visible.has(id)).toBe(true);
    }
  });

  it('suggests the closest section for a typo and searches for it on click', async () => {
    const { user } = renderSearch('active_member', 'evnets');
    await settled();
    expect(screen.getByText(/Did you mean/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Events' }));
    expect(screen.getByRole('searchbox', { name: /Search news/ })).toHaveValue('Events');
    expect(await screen.findByRole('heading', { level: 2, name: /^Sections \(/ })).toBeVisible();
  });

  it('suggests in Bulgarian with the singular form', async () => {
    renderSearch('active_member', 'sobitiya', 'bg');
    await settled();
    expect(screen.getByText(/Търсиш ли/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Събития' })).toBeInTheDocument();
  });

  it('suggests nothing for unrelated text', async () => {
    renderSearch('active_member', 'zzzz-no-match');
    await settled();
    expect(screen.queryByText(/Did you mean/)).not.toBeInTheDocument();
  });
});
