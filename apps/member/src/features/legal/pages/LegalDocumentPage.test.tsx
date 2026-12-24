import { describe, expect, it, vi } from 'vitest';

import { axeViolations, renderWithProviders, screen, within } from '@/test';

import { FIXTURE_CONTACTS, fixtureCatalogue, NO_CONTACTS } from '../legalFixtures.test-support';
import LegalDocumentPage from './LegalDocumentPage';

const catalogue = fixtureCatalogue();

function renderDocument(
  route: string,
  options: { lang?: 'bg' | 'en'; contacts?: typeof FIXTURE_CONTACTS } = {},
) {
  return renderWithProviders(
    <LegalDocumentPage catalogue={catalogue} contacts={options.contacts ?? FIXTURE_CONTACTS} />,
    { route, path: '/legal/:slug', persona: null, lang: options.lang ?? 'en' },
  );
}

describe('LegalDocumentPage', () => {
  it('shows the title, the version line and the rendered text', async () => {
    renderDocument('/legal/privacy');
    expect(
      await screen.findByRole('heading', { level: 2, name: 'Fixture privacy notice' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Version 2027-01, in force from 15 January 2027')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 4, name: 'What we keep' })).toBeInTheDocument();
    const mail = screen.getAllByRole('link', { name: 'privacy@example.invalid' })[0];
    expect(mail).toHaveAttribute('href', 'mailto:privacy@example.invalid');
    expect(screen.getByRole('link', { name: 'terms' })).toHaveAttribute('href', '/legal/terms');
  });

  it('is accessible in both languages', async () => {
    const en = renderDocument('/legal/privacy');
    await screen.findByRole('heading', { level: 2 });
    expect(await axeViolations(en.container)).toEqual([]);
    en.unmount();
    const bg = renderDocument('/legal/privacy?lang=bg', { lang: 'bg' });
    await screen.findByRole('heading', { level: 2, name: 'Тестова политика за поверителност' });
    expect(await axeViolations(bg.container)).toEqual([]);
  });

  it('follows the lang search parameter, whatever the interface language', async () => {
    renderDocument('/legal/terms?lang=bg', { lang: 'en' });
    expect(
      await screen.findByRole('heading', { level: 2, name: 'Тестови общи условия' }),
    ).toHaveAttribute('lang', 'bg');
    expect(screen.getByText('Версия 2027-01, в сила от 15 януари 2027 г.')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 4, name: 'Ползване на сайта' }).closest('[lang]'),
    ).toHaveAttribute('lang', 'bg');
  });

  it('ignores an unknown lang value and uses the app language', async () => {
    renderDocument('/legal/terms?lang=xx', { lang: 'bg' });
    expect(
      await screen.findByRole('heading', { level: 2, name: 'Тестови общи условия' }),
    ).toBeInTheDocument();
  });

  it('switches the language with a real control', async () => {
    const { user } = renderDocument('/legal/terms');
    await screen.findByRole('heading', { level: 2, name: 'Fixture terms of use' });
    const group = screen.getByRole('group', { name: 'Language of the text' });
    const english = within(group).getByRole('button', { name: 'English' });
    const bulgarian = within(group).getByRole('button', { name: 'Български' });
    expect(english).toHaveAttribute('aria-pressed', 'true');
    expect(bulgarian).toHaveAttribute('aria-pressed', 'false');
    expect(bulgarian).toHaveAttribute('lang', 'bg');

    await user.click(bulgarian);
    expect(
      await screen.findByRole('heading', { level: 2, name: 'Тестови общи условия' }),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole('group')).getByRole('button', { name: 'Български' }),
    ).toHaveAttribute('aria-pressed', 'true');

    await user.click(within(screen.getByRole('group')).getByRole('button', { name: 'English' }));
    expect(
      await screen.findByRole('heading', { level: 2, name: 'Fixture terms of use' }),
    ).toBeInTheDocument();
  });

  it('says in the English text that the Bulgarian one is binding', async () => {
    renderDocument('/legal/terms?lang=en', { lang: 'bg' });
    expect(await screen.findByText(/The Bulgarian text is the binding one/)).toBeInTheDocument();
  });

  it('has a table of contents for three or more headings, as a labelled nav', async () => {
    const { user } = renderDocument('/legal/privacy');
    const nav = await screen.findByRole('navigation', { name: 'Contents of this document' });
    const links = within(nav).getAllByRole('link');
    expect(links.map((l) => l.textContent)).toEqual([
      'Fixture privacy notice',
      'What we keep',
      'How long',
      'Your questions',
    ]);
    expect(links[1]).toHaveAttribute('href', '#what-we-keep');
    expect(document.getElementById('what-we-keep')).not.toBeNull();
    await user.tab();
    expect(screen.getByRole('button', { name: 'English' }) ?? true).toBeTruthy();
  });

  it('has no table of contents below three headings', async () => {
    renderDocument('/legal/youth'); // two headings
    await screen.findByRole('heading', { level: 2, name: 'Fixture youth protection policy' });
    expect(screen.queryByRole('navigation', { name: 'Contents of this document' })).toBeNull();
    renderDocument('/legal/photo'); // none
    await screen.findByRole('heading', { level: 2, name: 'Fixture photo consent' });
  });

  it('shows the fallback sentence when the contact is not configured', async () => {
    renderDocument('/legal/terms', { contacts: NO_CONTACTS });
    await screen.findByRole('heading', { level: 2, name: 'Fixture terms of use' });
    expect(screen.getByText(/Questions: the contact in the privacy notice\./)).toBeInTheDocument();
  });

  it('is a not-found page for an unknown slug, never a blank page', async () => {
    renderDocument('/legal/nonsense');
    expect(
      await screen.findByRole('heading', { level: 2, name: 'This document does not exist' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'All legal documents' })).toHaveAttribute(
      'href',
      '/legal',
    );
  });

  it('links back to the index when there is no history', async () => {
    renderDocument('/legal/terms');
    await screen.findByRole('heading', { level: 2, name: 'Fixture terms of use' });
    expect(screen.getAllByRole('link', { name: 'All legal documents' })[0]).toHaveAttribute(
      'href',
      '/legal',
    );
  });

  it('shows the footer on the page itself', async () => {
    renderDocument('/legal/terms');
    await screen.findByRole('heading', { level: 2, name: 'Fixture terms of use' });
    expect(screen.getByRole('navigation', { name: 'Legal information' })).toBeInTheDocument();
  });
});

describe('LegalDocumentPage: the files fail to load', () => {
  it('shows a plain error with a retry', async () => {
    vi.resetModules();
    vi.doMock('../legalContent', async (importOriginal) => {
      const actual = await importOriginal<Record<string, unknown>>();
      return {
        ...actual,
        getLegalCatalogue: () => {
          throw new Error('privacy.bg.md: the file is missing');
        },
      };
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { default: Page } = await import('./LegalDocumentPage');
    const { user } = renderWithProviders(<Page />, {
      route: '/legal/privacy',
      path: '/legal/:slug',
      persona: null,
    });
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(/Please try again/)).toBeInTheDocument();
    await user.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    vi.doUnmock('../legalContent');
  });
});
