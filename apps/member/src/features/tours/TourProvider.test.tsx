import userEvent from '@testing-library/user-event';
import { Route, Routes, useLocation } from 'react-router';
import { describe, expect, it } from 'vitest';

import { DEMO_USER_IDS } from '@/data/mock/seed/demoAccounts';
import { db } from '@/data/store';
import { renderWithProviders, screen, waitFor } from '@/test';

import { ShowTourAgain } from './components/ShowTourAgain';
import { TourProvider } from './TourProvider';

function Page() {
  const { pathname } = useLocation();
  return (
    <>
      <p>{`at ${pathname}`}</p>
      <ShowTourAgain />
    </>
  );
}

function renderTour(persona: 'active_member' | 'sysadmin' | 'parent', route = '/') {
  return renderWithProviders(
    <TourProvider>
      <Routes>
        <Route path="*" element={<Page />} />
      </Routes>
    </TourProvider>,
    { route, persona },
  );
}

const seenKeys = (userId: string) => db.get('toursSeen', userId)?.keys ?? [];

describe('TourProvider', () => {
  it('opens the member tour once for a person who answered the questionnaire', async () => {
    renderTour('active_member');
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByTestId('tour-progress')).toHaveTextContent(/^1 \/ \d+$/);
    expect(screen.getByRole('heading', { name: 'News' })).toBeInTheDocument();
  });

  it('Skip marks the shown sets seen, the home-screen card included', async () => {
    const user = userEvent.setup();
    renderTour('active_member');
    await screen.findByRole('dialog');
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() =>
      expect(seenKeys(DEMO_USER_IDS.active_member)).toEqual(['install', 'member']),
    );
  });

  it('Escape closes the tour and marks nothing', async () => {
    const user = userEvent.setup();
    renderTour('active_member');
    await screen.findByRole('dialog');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(seenKeys(DEMO_USER_IDS.active_member)).toEqual([]);
  });

  it('never opens over the first sign-in wizard or the questionnaire', async () => {
    renderTour('active_member', '/welcome');
    expect(await screen.findByText('at /welcome')).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('waits until the questionnaire is answered or skipped', async () => {
    db.remove('onboarding', DEMO_USER_IDS.active_member);
    renderTour('active_member');
    expect(await screen.findByText('at /')).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('Show the tour again forgets what was seen and opens it at once', async () => {
    const user = userEvent.setup();
    renderTour('parent');
    await screen.findByRole('dialog');
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Show the tour again' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'News' })).toBeInTheDocument();
  });

  it('shows an administrator the admin cards', async () => {
    const user = userEvent.setup();
    renderTour('sysadmin');
    await screen.findByRole('dialog');
    const titles: string[] = [];
    for (let i = 0; i < 30; i += 1) {
      titles.push(screen.getByRole('dialog').querySelector('h2')?.textContent ?? '');
      const next = screen.queryByRole('button', { name: 'Next' });
      if (!next) break;
      await user.click(next);
    }
    expect(titles).toEqual(
      expect.arrayContaining(['Admin console', 'Roles and mappings', 'Audit log']),
    );
  });
});
