import { describe, expect, it } from 'vitest';

import { axeViolations, renderWithProviders, screen, within } from '@/test';

import { FIXTURE_CONTACTS, fixtureCatalogue } from '../legalFixtures.test-support';
import LegalIndexPage from './LegalIndexPage';

const catalogue = fixtureCatalogue();

describe('LegalIndexPage', () => {
  it('lists the five documents in the fixed order with version and date', () => {
    renderWithProviders(<LegalIndexPage catalogue={catalogue} contacts={FIXTURE_CONTACTS} />, {
      route: '/legal',
      persona: null,
    });
    expect(screen.getByRole('heading', { level: 2, name: 'Legal documents' })).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'The five legal documents' });
    const items = within(list).getAllByRole('listitem');
    expect(items.map((item) => within(item).getByRole('link').textContent)).toEqual([
      'Fixture privacy notice',
      'Fixture terms of use',
      'Fixture youth protection policy',
      'Fixture photo consent',
      'Fixture parent consent',
    ]);
    expect(within(items[0] as HTMLElement).getByRole('link')).toHaveAttribute(
      'href',
      '/legal/privacy',
    );
    expect(
      within(items[2] as HTMLElement).getByText('Version 2027-01, in force from 15 January 2027'),
    ).toBeInTheDocument();
    expect(
      within(items[0] as HTMLElement).getByText(/What personal data we keep/),
    ).toBeInTheDocument();
  });

  it('says at the top that the Bulgarian text is binding', () => {
    renderWithProviders(<LegalIndexPage catalogue={catalogue} contacts={FIXTURE_CONTACTS} />, {
      route: '/legal',
      persona: null,
    });
    expect(screen.getByText(/The Bulgarian text is the binding one/)).toBeInTheDocument();
  });

  it('opens signed in as well, in Bulgarian', async () => {
    const { container } = renderWithProviders(
      <LegalIndexPage catalogue={catalogue} contacts={FIXTURE_CONTACTS} />,
      { route: '/legal', persona: 'active_member', lang: 'bg' },
    );
    expect(screen.getByRole('heading', { level: 2, name: 'Правни документи' })).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Тестова политика за поверителност' }),
    ).toBeInTheDocument();
    expect(await axeViolations(container)).toEqual([]);
  });

  it('is accessible in English', async () => {
    const { container } = renderWithProviders(
      <LegalIndexPage catalogue={catalogue} contacts={FIXTURE_CONTACTS} />,
      { route: '/legal', persona: null },
    );
    expect(await axeViolations(container)).toEqual([]);
  });

  it('takes its links from the paths it is given', () => {
    renderWithProviders(
      <LegalIndexPage
        catalogue={catalogue}
        contacts={FIXTURE_CONTACTS}
        paths={{ index: '/x', document: (slug) => `/x/${slug}` }}
      />,
      { route: '/legal', persona: null },
    );
    expect(screen.getByRole('link', { name: 'Fixture photo consent' })).toHaveAttribute(
      'href',
      '/x/photo',
    );
  });
});
