import { render, screen, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';

import { AppProviders } from '@/app/providers';
import { appRoutes } from '@/app/router';
import { queryKeys } from '@/data/hooks/queryKeys';
import { startSessionForUser } from '@/data/mock/repositories/authRepository';
import { DEMO_USER_IDS } from '@/data/mock/seed/demoAccounts';
import { setMockEuropeCoordinatorEmail } from '@/data/mock/testing';
import type { DemoPersonaId } from '@/domain';
import {
  axeViolations,
  createTestQueryClient,
  renderWithProviders,
  summarizeViolations,
} from '@/test';

import { FIND_A_JURISDICTION_URL, JURISDICTIONS } from '../jurisdictions';
import AbroadPage from './AbroadPage';

function renderAbroad(lang: 'en' | 'bg' = 'en', persona: DemoPersonaId = 'active_member') {
  return renderWithProviders(<AbroadPage />, { route: '/abroad', persona, lang });
}

/** The real route tree, for the guard. */
function renderRoute(persona: DemoPersonaId) {
  const queryClient = createTestQueryClient();
  queryClient.setQueryData(
    queryKeys.auth.session(),
    startSessionForUser(DEMO_USER_IDS[persona], null),
  );
  const router = createMemoryRouter(appRoutes, { initialEntries: ['/abroad'] });
  render(
    <AppProviders queryClient={queryClient} initialTheme="light" demoMode>
      <RouterProvider router={router} />
    </AppProviders>,
  );
}

const PAGE_LOAD = { timeout: 4000 };

describe('AbroadPage', () => {
  it('lists every jurisdiction with its group, as links that open in a new tab', () => {
    renderAbroad();
    expect(
      screen.getByRole('heading', { level: 1, name: 'DeMolay around the world' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Bulgaria is part of Region X of DeMolay International/),
    ).toBeInTheDocument();

    const list = screen
      .getByRole('heading', { level: 2, name: 'Jurisdictions in Europe' })
      .closest('section') as HTMLElement;
    for (const jurisdiction of JURISDICTIONS) {
      const link = within(list).getByRole('link', {
        name: new RegExp(`^${jurisdiction.name}\\s*\\(opens in a new tab\\)$`),
      });
      expect(link).toHaveAttribute('href', jurisdiction.url);
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    }
    expect(
      within(list).getByText('Czechia (confirmed, outside the directory)'),
    ).toBeInTheDocument();
    expect(within(list).getByText('Region IX (Europe)')).toBeInTheDocument();
    expect(within(list).getByRole('link', { name: /^All jurisdictions/ })).toHaveAttribute(
      'href',
      FIND_A_JURISDICTION_URL,
    );
    expect(within(list).getByRole('link', { name: /^See the world map/ })).toHaveAttribute(
      'href',
      FIND_A_JURISDICTION_URL,
    );
    expect(
      within(list).getByText(
        'The list of regions was checked on 24 December 2026 on beademolay.org.',
      ),
    ).toBeInTheDocument();
  });

  it('makes every country on the map a named link, with a legend and the illustrative note', () => {
    renderAbroad();
    const map = screen.getByRole('group', { name: 'Map of DeMolay jurisdictions in Europe' });
    expect(map).toHaveAccessibleDescription(
      'Simplified, illustrative map, not geodetically accurate.',
    );
    const links = within(map).getAllByRole('link');
    expect(links).toHaveLength(JURISDICTIONS.length);
    const bulgaria = within(map).getByRole('link', {
      name: 'Bulgaria: DeMolay Bulgaria, site of the jurisdiction (opens in a new tab)',
    });
    expect(bulgaria).toHaveAttribute('href', 'https://demolay.bg/');
    expect(bulgaria).toHaveAttribute('rel', 'noopener noreferrer');
    const legend = screen.getByRole('list', { name: 'Legend' });
    expect(
      within(legend)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([
      'DeMolay Bulgaria',
      'Region X (Europe)',
      'Czechia (confirmed, outside the directory)',
      'Region IX (Europe)',
    ]);
  });

  it('offers a mailto button to the Europe coordinator when the setting is set', async () => {
    renderAbroad();
    const button = await screen.findByRole('link', {
      name: 'Contact the DeMolay Europe coordinator',
    });
    expect(button).toHaveAttribute('href', 'mailto:europe.coordinator@example.org');
  });

  it('hides the contact button while the setting is empty', async () => {
    setMockEuropeCoordinatorEmail('');
    renderAbroad();
    await screen.findByRole('heading', { level: 2, name: 'Jurisdictions in Europe' });
    // Let the setting query settle before asserting absence.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(
      screen.queryByRole('link', { name: 'Contact the DeMolay Europe coordinator' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Travelling or moving abroad?' }),
    ).not.toBeInTheDocument();
  });

  it('renders in Bulgarian with the English country names marked as English', async () => {
    renderAbroad('bg');
    expect(
      screen.getByRole('heading', { level: 1, name: 'Дьо Моле по света' }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole('link', { name: 'Свържи се с координатора на Дьо Моле за Европа' }),
    ).toBeInTheDocument();
    expect(screen.getAllByText('Регион IX (Европа)').length).toBeGreaterThan(0);
    const name = screen.getAllByText('Portugal').find((el) => el.tagName === 'SPAN');
    expect(name).toHaveAttribute('lang', 'en');
  });

  it('has no axe violations', async () => {
    const { container } = renderAbroad();
    await screen.findByRole('link', { name: 'Contact the DeMolay Europe coordinator' });
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });

  it('is denied to a parent', async () => {
    renderRoute('parent');
    expect(
      await screen.findByRole(
        'heading',
        { level: 1, name: "You don't have access to this page" },
        PAGE_LOAD,
      ),
    ).toBeInTheDocument();
  });

  it('opens through the real route for an active member', async () => {
    renderRoute('active_member');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'DeMolay around the world' }, PAGE_LOAD),
    ).toBeInTheDocument();
  });
});
