import { useLocation } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ConflictError } from '@/data/errors';
import { repositories } from '@/data/registry';
import { DEMO_USER_IDS } from '@/data/mock/seed/demoAccounts';
import { setMockConsentVersions } from '@/data/mock/services/consents';
import { db } from '@/data/store';
import { clock } from '@/lib/clock';
import {
  axeViolations,
  renderWithProviders,
  screen,
  summarizeViolations,
  waitFor,
  within,
} from '@/test';

import { fixtureCatalogue } from '../legalFixtures.test-support';
import AcceptTermsPage from './AcceptTermsPage';

afterEach(() => vi.restoreAllMocks());

const USER = DEMO_USER_IDS.chapter_treasurer;

function Where() {
  const { pathname, search } = useLocation();
  return <p>{`at ${pathname}${search}`}</p>;
}

function renderPage(route = '/accept-terms?next=%2Fevents', lang: 'en' | 'bg' = 'en') {
  return renderWithProviders(<AcceptTermsPage catalogue={fixtureCatalogue()} />, {
    route,
    path: '/accept-terms',
    routes: [{ path: '*', element: <Where /> }],
    persona: 'chapter_treasurer',
    lang,
  });
}

const photoRow = () =>
  db
    .require('members', USER, 'member')
    .private.consents.filter((c) => c.kind === 'photo')
    .at(-1);

describe('AcceptTermsPage', () => {
  it('moves focus to the heading and lists one required box per stale kind, with its documents', async () => {
    setMockConsentVersions({ privacy: '2027-02', terms: '2027-02' });
    renderPage();
    const heading = await screen.findByRole('heading', {
      level: 1,
      name: 'We updated these documents',
    });
    await waitFor(() => expect(heading).toHaveFocus());

    const privacy = screen.getByRole('checkbox', { name: /privacy notice/ });
    const terms = screen.getByRole('checkbox', { name: /terms of use/ });
    expect(privacy).not.toBeChecked();
    expect(terms).not.toBeChecked();
    expect(screen.queryByRole('checkbox', { name: /Photos of me/ })).not.toBeInTheDocument();

    // Each document: its version, its date and a link that opens in a new tab.
    const termsGroup = screen.getByRole('group', { name: 'Terms of use' });
    const links = within(termsGroup).getAllByRole('link');
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '/legal/terms',
      '/legal/youth',
      '/legal/parent',
    ]);
    expect(
      within(termsGroup).getAllByText(/Version 2027-01, in force from 15 January 2027/),
    ).toHaveLength(3);
    for (const a of links) expect(a).toHaveAttribute('target', '_blank');
  });

  it('keeps Accept disabled until every listed required box is ticked, then goes to next', async () => {
    setMockConsentVersions({ privacy: '2027-02', terms: '2027-02' });
    const { user } = renderPage();
    const accept = await screen.findByRole('button', { name: 'Accept and continue' });
    expect(accept).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: /terms of use/ }));
    expect(accept).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: /privacy notice/ }));
    expect(accept).toBeEnabled();
    await user.click(accept);
    expect(await screen.findByText('at /events')).toBeInTheDocument();

    const rows = db
      .require('members', USER, 'member')
      .private.consents.filter((c) => c.version === '2027-02');
    expect(rows.map((r) => r.kind).sort()).toEqual(['privacy', 'terms']);
  });

  it('asks for one box only when one kind is stale', async () => {
    setMockConsentVersions({ terms: '2027-03' });
    const { user } = renderPage();
    expect(await screen.findAllByRole('checkbox')).toHaveLength(1);
    await user.click(screen.getByRole('checkbox', { name: /terms of use/ }));
    await user.click(screen.getByRole('button', { name: 'Accept and continue' }));
    expect(await screen.findByText('at /events')).toBeInTheDocument();
  });

  it('never blocks on photo: the photo choice is optional, and unticked records a decline', async () => {
    setMockConsentVersions({ terms: '2027-03', photo: '2027-03' });
    const { user } = renderPage();
    const photo = await screen.findByRole('checkbox', { name: /Photos of me/ });
    expect(photo).not.toBeChecked();
    expect(photo).not.toHaveAttribute('aria-required', 'true');
    await user.click(screen.getByRole('checkbox', { name: /terms of use/ }));
    await user.click(screen.getByRole('button', { name: 'Accept and continue' }));
    expect(await screen.findByText('at /events')).toBeInTheDocument();
    expect(photoRow()).toMatchObject({ version: '2027-03', granted: false });
  });

  it('records a ticked photo choice as a grant of the new version', async () => {
    setMockConsentVersions({ terms: '2027-03', photo: '2027-03' });
    const { user } = renderPage();
    await user.click(await screen.findByRole('checkbox', { name: /Photos of me/ }));
    await user.click(screen.getByRole('checkbox', { name: /terms of use/ }));
    await user.click(screen.getByRole('button', { name: 'Accept and continue' }));
    expect(await screen.findByText('at /events')).toBeInTheDocument();
    expect(photoRow()).toMatchObject({ version: '2027-03' });
    expect(photoRow()?.granted).toBeUndefined();
  });

  it.each(['https://elsewhere', '//elsewhere', 'javascript:alert(1)'])(
    'follows only an in-app next: %s goes home',
    async (next) => {
      setMockConsentVersions({ terms: '2027-03' });
      const { user } = renderPage(`/accept-terms?next=${encodeURIComponent(next)}`);
      await user.click(await screen.findByRole('checkbox', { name: /terms of use/ }));
      await user.click(screen.getByRole('button', { name: 'Accept and continue' }));
      expect(await screen.findByText('at /')).toBeInTheDocument();
    },
  );

  it('shows what failed, moves focus to the message and keeps the boxes', async () => {
    setMockConsentVersions({ terms: '2027-03' });
    vi.spyOn(repositories.legal, 'acceptCurrent').mockRejectedValue(
      new ConflictError('legalDb.errors.nothingToRenew'),
    );
    const { user } = renderPage();
    await user.click(await screen.findByRole('checkbox', { name: /terms of use/ }));
    await user.click(screen.getByRole('button', { name: 'Accept and continue' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('The documents are already up to date.');
    await waitFor(() => expect(alert).toHaveFocus());
    expect(screen.getByRole('checkbox', { name: /terms of use/ })).toBeChecked();
  });

  it('always offers Sign out', async () => {
    setMockConsentVersions({ terms: '2027-03' });
    const { user } = renderPage();
    await user.click(await screen.findByRole('button', { name: 'Sign out instead' }));
    await waitFor(() => expect(db.getMeta('session')).toBeNull());
  });

  it('says so, and offers a way on, when nothing has changed', async () => {
    renderPage();
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Your documents are up to date' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Continue' })).toHaveAttribute('href', '/events');
    expect(screen.queryByRole('button', { name: 'Accept and continue' })).not.toBeInTheDocument();
  });

  it('a person under 14 has no Accept button: a parent has to accept, and only Sign out is offered', async () => {
    setMockConsentVersions({ terms: '2027-03' });
    const year = clock.now().getUTCFullYear() - 13;
    db.update('members', USER, (m) => ({
      ...m,
      private: { ...m.private, birthDate: `${year}-01-01` },
    }));
    renderPage();
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'A parent has to accept these documents',
      }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Accept/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign out instead' })).toBeInTheDocument();
    expect(screen.getAllByRole('link').length).toBeGreaterThan(0);
  });

  it('reads in Bulgarian in the singular', async () => {
    setMockConsentVersions({ terms: '2027-03' });
    renderPage('/accept-terms', 'bg');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Обновихме документите' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Преди да продължиш/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Приеми и продължи' })).toBeInTheDocument();
  });

  it('has no axe violations in either language, with and without the photo choice', async () => {
    setMockConsentVersions({ privacy: '2027-02', terms: '2027-02', photo: '2027-02' });
    for (const lang of ['en', 'bg'] as const) {
      const { container, unmount } = renderPage('/accept-terms', lang);
      await screen.findByRole('button', {
        name: lang === 'en' ? 'Accept and continue' : 'Приеми и продължи',
      });
      expect(summarizeViolations(await axeViolations(container))).toEqual([]);
      unmount();
    }
  });
});
