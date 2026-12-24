import { describe, expect, it } from 'vitest';

import { DEMO_USER_IDS } from '@/data/mock/seed/demoAccounts';
import { setMockConsentVersions } from '@/data/mock/services/consents';
import { db } from '@/data/store';
import { clock } from '@/lib/clock';
import { axeViolations, renderWithProviders, screen, summarizeViolations, waitFor } from '@/test';

import { fixtureCatalogue } from '../legalFixtures.test-support';
import { ParentRenewCards } from './ParentRenewCard';

const CHILD = DEMO_USER_IDS.active_member;

/** The child of parent.demo becomes 13 and has consents a parent gave. */
function childUnder14(given = true) {
  const year = clock.now().getUTCFullYear() - 13;
  db.update('members', CHILD, (m) => ({
    ...m,
    private: {
      ...m.private,
      birthDate: `${year}-01-01`,
      consents: m.private.consents.map((c) => ({
        ...c,
        ...(given ? { givenByUserId: DEMO_USER_IDS.parent } : {}),
      })),
    },
  }));
}

const renderCards = (lang: 'en' | 'bg' = 'en') =>
  renderWithProviders(<ParentRenewCards catalogue={fixtureCatalogue()} />, {
    persona: 'parent',
    lang,
  });

describe('ParentRenewCards', () => {
  it('shows nothing for a child of 14 or more', async () => {
    setMockConsentVersions({ terms: '2027-03' });
    renderCards();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('region', { name: /confirmation/ })).not.toBeInTheDocument();
  });

  it('shows nothing while the child is up to date', async () => {
    childUnder14();
    renderCards();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('button', { name: 'Confirm' })).not.toBeInTheDocument();
  });

  it('shows one card with the first name only, the documents and one Confirm button', async () => {
    childUnder14();
    setMockConsentVersions({ terms: '2027-03' });
    renderCards();
    const card = await screen.findByRole('region', {
      name: 'Martin needs your confirmation of the updated documents',
    });
    expect(card).toBeInTheDocument();
    expect(card.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}|13|age|born/i);
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.getAllByRole('link').map((a) => a.getAttribute('href'))).toContain(
      '/legal/terms',
    );
  });

  it('confirms for the child, writes the rows as the parent and the card goes away', async () => {
    childUnder14();
    setMockConsentVersions({ terms: '2027-03' });
    const { user } = renderCards();
    await user.click(await screen.findByRole('button', { name: 'Confirm' }));
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: /confirmation/ })).not.toBeInTheDocument(),
    );
    const rows = db
      .require('members', CHILD, 'member')
      .private.consents.filter((c) => c.version === '2027-03');
    expect(rows.map((r) => r.kind)).toEqual(['terms']);
    expect(rows[0]?.givenByUserId).toBe(DEMO_USER_IDS.parent);
  });

  it('speaks to the parent in the polite form in Bulgarian', async () => {
    childUnder14();
    setMockConsentVersions({ terms: '2027-03' });
    renderCards('bg');
    expect(
      await screen.findByRole('region', {
        name: /^Необходимо е вашето потвърждение за обновените документи на \S+$/,
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Потвърждавам' })).toBeInTheDocument();
  });

  it('has no axe violations', async () => {
    childUnder14();
    setMockConsentVersions({ terms: '2027-03' });
    for (const lang of ['en', 'bg'] as const) {
      const { container, unmount } = renderCards(lang);
      await screen.findByRole('region', { name: /confirmation|потвърждение/ });
      expect(summarizeViolations(await axeViolations(container))).toEqual([]);
      unmount();
    }
  });
});
