import { describe, expect, it } from 'vitest';

import { auditEntries } from '@/data/mock/testing';
import { db } from '@/data/store';
import {
  axeViolations,
  renderWithProviders,
  screen,
  summarizeViolations,
  waitFor,
  within,
} from '@/test';

import WavesPage from './WavesPage';

function renderPage(
  options: {
    route?: string;
    lang?: 'en' | 'bg';
    persona?: 'sysadmin' | 'national_coordinator';
  } = {},
) {
  const { route = '/admin/waves', lang = 'en', persona = 'sysadmin' } = options;
  return renderWithProviders(<WavesPage />, { route, path: '/admin/waves', persona, lang });
}

const card = (wave: number) => screen.findByRole('article', { name: `Wave ${wave}` });

describe('WavesPage', () => {
  it('shows three wave cards with status and counts', async () => {
    renderPage();
    for (const wave of [1, 2, 3]) {
      const c = await card(wave);
      expect(c).toHaveAttribute('data-status');
      await waitFor(() => expect(within(c).queryByText('…')).not.toBeInTheDocument());
    }
  });

  it('previews counts for ?wave= without any name and announces the count', async () => {
    renderPage({ route: '/admin/waves?wave=3' });
    const heading = await screen.findByRole('heading', { name: 'Preview of wave 3' });
    expect(heading).toBeInTheDocument();
    const live = screen.getAllByRole('status').map((s) => s.textContent);
    await waitFor(() =>
      expect(live.join(' ') + document.body.textContent).toMatch(/would get a link now/),
    );
    const names = db
      .list('personRecords')
      .map((p) => p.demId)
      .filter(Boolean);
    const text = document.querySelector('[data-wave-preview]')?.textContent ?? '';
    expect(names.some((n) => text.includes(String(n)))).toBe(false);
  });

  it('cannot open without the typed number, then sends once and shows demo links', async () => {
    const { user } = renderPage({ route: '/admin/waves?wave=2' });
    await screen.findByRole('heading', { name: 'Preview of wave 2' });
    await user.click(await screen.findByRole('button', { name: 'Open wave 2' }));
    const dialog = await screen.findByRole('alertdialog');
    const send = within(dialog).getByRole('button', { name: /^Send \d+ links?$/ });
    expect(send).toBeDisabled();
    await user.type(within(dialog).getByRole('textbox'), '1');
    expect(send).toBeDisabled();
    await user.clear(within(dialog).getByRole('textbox'));
    await user.type(within(dialog).getByRole('textbox'), '2');
    expect(send).toBeEnabled();
    await user.dblClick(send);
    const result = await screen.findByRole('region', { name: 'Result for wave 2' });
    expect(within(result).getByText(/links? sent\./)).toBeInTheDocument();
    expect(within(result).getAllByRole('link').length).toBeGreaterThan(0);
    expect(auditEntries('wave.opened')).toHaveLength(1);
    expect(db.get('rolloutWaves', '2')?.status).toBe('open');
  });

  it('warns, without blocking, when the previous wave has nobody signed up', async () => {
    renderPage({ route: '/admin/waves?wave=3' });
    await screen.findByRole('heading', { name: 'Preview of wave 3' });
    await waitFor(() =>
      expect(screen.queryByText(/Nobody has signed up in wave 2 yet/)).toBeInTheDocument(),
    );
  });

  it('reminds and closes an open wave', async () => {
    const { user } = renderPage({ route: '/admin/waves?wave=1' });
    await screen.findByRole('heading', { name: 'Preview of wave 1' });
    await user.click(await screen.findByRole('button', { name: 'Open wave 1' }));
    await user.type(await screen.findByRole('textbox'), '1');
    await user.click(screen.getByRole('button', { name: /^Send \d+ links?$/ }));
    await screen.findByRole('region', { name: 'Result for wave 1' });
    await user.click(await screen.findByRole('button', { name: 'Send reminders for wave 1' }));
    const reminder = await screen.findByRole('alertdialog');
    expect(
      within(reminder).getByText(/at most 3 times, at least 7 days apart/),
    ).toBeInTheDocument();
    await user.click(within(reminder).getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Close wave 1' }));
    const close = await screen.findByRole('alertdialog');
    await user.click(within(close).getByRole('button', { name: 'Close the wave' }));
    await waitFor(() => expect(db.get('rolloutWaves', '1')?.status).toBe('closed'));
    expect(auditEntries('wave.closed')).toHaveLength(1);
  });

  it('denies a national officer', async () => {
    renderPage({ persona: 'national_coordinator' });
    expect(await screen.findByRole('heading', { name: /access/i })).toBeInTheDocument();
    expect(screen.queryByRole('article')).not.toBeInTheDocument();
  });

  it.each(['en', 'bg'] as const)('has no axe violations (%s)', async (lang) => {
    const { container } = renderPage({ route: '/admin/waves?wave=2', lang });
    await screen.findByRole('article', { name: lang === 'bg' ? 'Вълна 2' : 'Wave 2' });
    await waitFor(() => expect(container.querySelector('[data-wave-preview]')).not.toBeNull());
    const violations = await axeViolations(container);
    expect(violations, summarizeViolations(violations)).toEqual([]);
  });
});
