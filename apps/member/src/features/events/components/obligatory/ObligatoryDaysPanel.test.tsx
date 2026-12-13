import { afterEach, describe, expect, it } from 'vitest';

import type { DemoPersonaId, Locale } from '@/domain';
import { OBLIGATORY_DAY_IDS } from '@/domain';
import { repositories } from '@/data/registry';
import { signInAsUser } from '@/data/mock/testing';
import { DEMO_USER_IDS } from '@/data/mock/seed/demoAccounts';
import { resetClock, setClock } from '@/lib/clock';
import { axeViolations, renderWithProviders, screen, summarizeViolations, within } from '@/test';

import { ObligatoryDaysPanel } from './ObligatoryDaysPanel';

afterEach(() => resetClock());

async function renderPanel(persona: DemoPersonaId = 'active_member', lang: Locale = 'en') {
  setClock(new Date('2026-06-15T09:00:00Z'));
  const result = renderWithProviders(<ObligatoryDaysPanel />, {
    route: '/events',
    path: '/events',
    persona,
    lang,
  });
  await result.user.click(
    screen.getByRole('button', { name: lang === 'en' ? /The seven obligatory days/ : /Седемте/ }),
  );
  return result;
}

function card(name: string) {
  return screen.getByRole('button', { name }).closest('li') as HTMLElement;
}

describe('ObligatoryDaysPanel', () => {
  it('lists the seven days with the home chapter progress', async () => {
    await renderPanel();
    const list = screen.getByRole('list', { name: 'The seven obligatory days, in order' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(7);
    expect(within(card('Day of Comfort')).getByText(/^Planned for /)).toBeInTheDocument();
    expect(within(card("Parents' Day")).getByText(/^Held on /)).toBeInTheDocument();
    for (const name of [
      'Frank S. Land Memorial Day',
      "Patriots' Day",
      'Devotional Day',
      'Educational Day',
      'My Government Day',
    ]) {
      expect(within(card(name)).getByText('Not planned yet')).toBeInTheDocument();
    }
    expect(screen.queryByText('In season now')).not.toBeInTheDocument();
  });

  it('shows the season badge in the Day of Comfort season', async () => {
    setClock(new Date('2026-11-20T09:00:00Z'));
    const { user } = renderWithProviders(<ObligatoryDaysPanel />, { persona: 'active_member' });
    await user.click(screen.getByRole('button', { name: /The seven obligatory days/ }));
    expect(within(card('Day of Comfort')).getByText('In season now')).toBeInTheDocument();
    expect(screen.getAllByText('In season now')).toHaveLength(1);
  });

  it('collapses and expands', async () => {
    const { user } = await renderPanel();
    const toggle = screen.getByRole('button', { name: /The seven obligatory days/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('list', { name: /in order/ })).not.toBeInTheDocument();
  });

  it('opens the description and offers "Plan this day" to event planners only', async () => {
    const { user } = await renderPanel('chapter_chairman');
    await user.click(screen.getByRole('button', { name: 'Day of Comfort' }));
    const dialog = await screen.findByRole('dialog', { name: 'Day of Comfort' });
    expect(within(dialog).getByText(/15 November/)).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Plan this day' })).toHaveAttribute(
      'href',
      '/events/new?day=comfort',
    );
  });

  it.each<DemoPersonaId>(['chapter_secretary', 'active_member'])(
    'does not offer "Plan this day" to %s',
    async (persona) => {
      const { user } = await renderPanel(persona);
      await user.click(screen.getByRole('button', { name: 'Day of Comfort' }));
      const dialog = await screen.findByRole('dialog', { name: 'Day of Comfort' });
      expect(within(dialog).getByText(/How the day is marked/)).toBeInTheDocument();
      expect(within(dialog).queryByRole('link', { name: 'Plan this day' })).not.toBeInTheDocument();
    },
  );

  it('links to the announcement through the news search', async () => {
    await renderPanel();
    expect(screen.getByRole('link', { name: 'Read the announcement' })).toHaveAttribute(
      'href',
      '/news?q=seven+obligatory+days',
    );
  });

  it.each<DemoPersonaId>(['chapter_chairman', 'active_member'])(
    'has no chapters overview for %s',
    async (persona) => {
      await renderPanel(persona);
      expect(screen.queryByRole('heading', { name: /Chapters overview/ })).not.toBeInTheDocument();
    },
  );

  it.each<DemoPersonaId>(['national_coordinator', 'sysadmin'])(
    'shows the chapters overview to %s',
    async (persona) => {
      await renderPanel(persona);
      expect(await screen.findByRole('heading', { name: 'Chapters overview, 2026' })).toBeVisible();
      const table = screen.getByRole('table', { name: /every chapter/ });
      expect(within(table).getAllByRole('columnheader')).toHaveLength(8);
      const rowHeaders = within(table).getAllByRole('rowheader');
      expect(rowHeaders).toHaveLength(6);
      expect(rowHeaders.at(-1)).toHaveTextContent('National events');
    },
  );

  it('renders in Bulgarian with the seven names', async () => {
    await renderPanel('active_member', 'bg');
    for (const name of [
      'Ден в памет на Франк С. Ленд',
      'Ден на комфорта',
      'Ден на патриотите',
      'Ден на предаността',
      'Ден на образованието',
      'Ден на родителите',
      'Ден на моето правителство',
    ]) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }
    expect(screen.getByRole('link', { name: 'Прочети съобщението' })).toHaveAttribute(
      'href',
      expect.stringContaining('q='),
    );
  });

  it.each<Locale>(['en', 'bg'])('has no axe violations with the overview (%s)', async (lang) => {
    const { container } = await renderPanel('national_coordinator', lang);
    await screen.findByRole('table');
    const violations = await axeViolations(container);
    expect(summarizeViolations(violations)).toEqual([]);
  });
});

describe('the announcement query', () => {
  it.each([
    ['en', 'seven obligatory days'],
    ['bg', 'седемте задължителни дни'],
  ])('finds the national announcement in %s', async (_lang, search) => {
    signInAsUser(DEMO_USER_IDS.active_member);
    const posts = await repositories.posts.list({ search });
    expect(posts.map((p) => p.id)).toContain('ann-nat-obligatory-days');
  });

  it('is the text of the translation', () => {
    expect(OBLIGATORY_DAY_IDS).toHaveLength(7);
  });
});
