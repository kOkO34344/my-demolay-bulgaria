import { describe, expect, it, vi } from 'vitest';

import { canAccessRoute } from '@/auth';
import { createMockDuesRepository } from '@/data/mock/repositories/duesRepository';
import { goldenId } from '@/data/mock/seed/duesGolden';
import { auditEntries, signInAs } from '@/data/mock/testing';
import { db } from '@/data/store';
import type { Role } from '@/domain';
import { goldenLedger } from '@/features/dues/lib/duesTesting';
import {
  axeViolations,
  personaSubject,
  renderWithProviders,
  screen,
  summarizeViolations,
  waitFor,
  within,
  type RenderWithProvidersOptions,
} from '@/test';

import TreasuryPage from './TreasuryPage';

vi.mock('../lib/download', () => ({ downloadBlob: vi.fn() }));

const NATIONAL = { level: 'national' } as const;
const asRole = (role: Role) => ({ grants: { roles: [{ role, scope: NATIONAL }] } });

function renderTreasury(route = '/treasury', options: RenderWithProvidersOptions = {}) {
  goldenLedger();
  return renderWithProviders(<TreasuryPage />, {
    route,
    path: '/treasury',
    persona: 'sysadmin',
    ...options,
  });
}

const chapterName = (id: string) => db.get('chapters', id)?.name.en as string;

describe('TreasuryPage, overview', () => {
  it('gives a national reader every chapter and the old debts apart', async () => {
    const { container } = renderTreasury();
    const byChapter = await screen.findByRole('table', { name: 'Figures by chapter' });
    expect(within(byChapter).getByText(chapterName('ch-1'))).toBeInTheDocument();
    expect(within(byChapter).getByText(chapterName('ch-2'))).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Chapter' })).toBeInTheDocument();
    signInAs('sysadmin');
    const overview = await createMockDuesRepository().overview();
    const figures = screen.getByRole('region', { name: 'Figures' });
    expect(figures).toHaveTextContent(`Collected€${(overview.collectedCents / 100).toFixed(2)}`);
    const legacy = screen.getByRole('region', { name: 'Old debts (2022–2026)' });
    expect(legacy).toHaveTextContent(
      `Still owed€${(overview.legacy.balanceCents / 100).toFixed(2)}`,
    );
    // the old debts are never in the figures
    expect(figures).not.toHaveTextContent(`€${(overview.legacy.balanceCents / 100).toFixed(2)}`);
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });

  it('limits a chapter Treasurer to the own chapter, with no chapter filter', async () => {
    renderTreasury('/treasury', { persona: 'chapter_treasurer' });
    expect(await screen.findByRole('region', { name: 'Figures' })).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Figures by chapter' })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Chapter' })).not.toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(chapterName('ch-2'));
  });

  it('is accessible in Bulgarian', async () => {
    const { container } = renderTreasury('/treasury', { lang: 'bg' });
    expect(await screen.findByRole('table', { name: 'Суми по обители' })).toBeInTheDocument();
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });
});

describe('TreasuryPage, members', () => {
  it('shows a chapter Treasurer only the own chapter, with the old debts in their own column', async () => {
    const { container } = renderTreasury('/treasury?tab=members', { persona: 'chapter_treasurer' });
    const table = await screen.findByRole('table', { name: 'Members and their dues' });
    expect(within(table).getByRole('columnheader', { name: 'Old debts' })).toBeInTheDocument();
    expect(within(table).getByText('Asen Mirchev')).toBeInTheDocument();
    expect(within(table).queryByText('Nayden Ozhekov')).not.toBeInTheDocument();
    expect(within(table).queryByText(chapterName('ch-2'))).not.toBeInTheDocument();
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });

  it('opens the ledger in a drawer: a chapter Treasurer records but cannot void or adjust', async () => {
    const { user } = renderTreasury('/treasury?tab=members', { persona: 'chapter_treasurer' });
    await user.click(await screen.findByRole('button', { name: 'Asen Mirchev' }));
    const drawer = await screen.findByRole('dialog', { name: 'Asen Mirchev' });
    expect(
      await within(drawer).findByRole('button', { name: 'Record payment' }),
    ).toBeInTheDocument();
    expect(within(drawer).queryByRole('button', { name: 'Adjust' })).not.toBeInTheDocument();
    expect(within(drawer).queryByRole('button', { name: /^Void/ })).not.toBeInTheDocument();
    expect(within(drawer).getByRole('link', { name: /^Receipt DM-R-2027-/ })).toBeInTheDocument();
    expect(summarizeViolations(await axeViolations(drawer))).toEqual([]);
  });

  it('lets a national Treasurer void a payment and adjust', async () => {
    const { user } = renderTreasury(
      `/treasury?tab=members&person=${goldenId('990101')}`,
      asRole('nat_treas'),
    );
    const drawer = await screen.findByRole('dialog', { name: 'Asen Mirchev' });
    expect(await within(drawer).findByRole('button', { name: 'Adjust' })).toBeInTheDocument();
    await user.click(within(drawer).getByRole('button', { name: /^Void the payment of €8\.00/ }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Void this payment?' });
    await user.type(
      within(confirm).getByRole('textbox', { name: /Reason/ }),
      'Recorded on the wrong person',
    );
    await user.click(within(confirm).getByRole('button', { name: 'Void payment' }));
    await waitFor(() => expect(auditEntries('dues.payment_voided')).toHaveLength(1));
    expect(await within(drawer).findByText('Voided')).toBeInTheDocument();
  });

  it('shows a Chairman the ledger without recording', async () => {
    renderTreasury(`/treasury?tab=members&person=${goldenId('990101')}`, {
      persona: 'chapter_chairman',
    });
    const drawer = await screen.findByRole('dialog', { name: 'Asen Mirchev' });
    expect(
      await within(drawer).findByRole('table', { name: 'Charges by period' }),
    ).toBeInTheDocument();
    expect(
      within(drawer).queryByRole('button', { name: 'Record payment' }),
    ).not.toBeInTheDocument();
  });

  it('exports balances with one audit entry, after the warning', async () => {
    const { downloadBlob } = await import('../lib/download');
    const { user } = renderTreasury('/treasury?tab=members', asRole('nat_treas'));
    await screen.findByRole('table', { name: 'Members and their dues' });
    await user.click(screen.getByRole('button', { name: 'Balances (CSV)' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Export balances?' });
    expect(confirm).toHaveTextContent('The file holds names and amounts.');
    await user.click(within(confirm).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(downloadBlob).toHaveBeenCalledTimes(1));
    expect(auditEntries('dues.exported')).toHaveLength(1);
  });
});

describe('TreasuryPage, payments', () => {
  async function recordFromReference(user: ReturnType<typeof renderTreasury>['user']) {
    await user.click(await screen.findByRole('button', { name: 'Record payment' }));
    const dialog = await screen.findByRole('dialog', { name: 'Record a payment' });
    await user.type(
      within(dialog).getByRole('textbox', { name: 'Payment reference (optional)' }),
      'DM-990102-2027-01',
    );
    await user.click(await within(dialog).findByRole('button', { name: /^Boyan Penchev, 990102/ }));
    await user.type(within(dialog).getByRole('textbox', { name: 'Amount in euro' }), '4,00');
    await user.click(within(dialog).getByRole('button', { name: 'Record payment' }));
    return dialog;
  }

  it('records a transfer from a pasted reference and the balance drops', async () => {
    const { user } = renderTreasury('/treasury?tab=payments', { persona: 'chapter_treasurer' });
    signInAs('chapter_treasurer');
    const before = await createMockDuesRepository().personLedger(goldenId('990102'));
    expect(before.balances.current.balanceCents).toBe(400);
    const recorded = auditEntries('dues.payment_recorded').length;
    await recordFromReference(user);
    expect(
      await screen.findByText(/^Payment recorded\. Receipt DM-R-2027-\d{6}\.$/),
    ).toBeInTheDocument();
    const after = await createMockDuesRepository().personLedger(goldenId('990102'));
    expect(after.balances.current.balanceCents).toBe(0);
    expect(auditEntries('dues.payment_recorded')).toHaveLength(recorded + 1);
  });

  it('asks for a second confirmation of a possible duplicate', async () => {
    const { user } = renderTreasury('/treasury?tab=payments', { persona: 'chapter_treasurer' });
    signInAs('chapter_treasurer');
    await createMockDuesRepository().recordPayment({
      person: goldenId('990102'),
      ledger: 'current',
      method: 'bank_transfer',
      amountCents: 400,
      receivedOn: '2027-01-10',
      reference: 'DM-990102-2027-01',
    });
    const recorded = auditEntries('dues.payment_recorded').length;
    const dialog = await recordFromReference(user);
    const warning = await within(dialog).findByRole('alert');
    expect(warning).toHaveTextContent('already recorded');
    await user.click(within(warning).getByRole('button', { name: 'Record it anyway' }));
    await waitFor(() => expect(auditEntries('dues.payment_recorded')).toHaveLength(recorded + 1));
  });

  it('refuses an empty form and focuses the first invalid field', async () => {
    const { user } = renderTreasury('/treasury?tab=payments', { persona: 'chapter_treasurer' });
    await user.click(await screen.findByRole('button', { name: 'Record payment' }));
    const dialog = await screen.findByRole('dialog', { name: 'Record a payment' });
    await user.click(within(dialog).getByRole('button', { name: 'Record payment' }));
    expect(within(dialog).getByRole('textbox', { name: 'Find the person' })).toHaveFocus();
    expect(within(dialog).getByText('Choose the person who paid.')).toBeInTheDocument();
    expect(summarizeViolations(await axeViolations(dialog))).toEqual([]);
  });

  it('offers no recording to a Chairman or the Executive Officer', async () => {
    const chairman = renderTreasury('/treasury?tab=payments', { persona: 'chapter_chairman' });
    expect(
      await screen.findByText('You can see payments but not record them.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Record payment' })).not.toBeInTheDocument();
    chairman.unmount();
    renderTreasury('/treasury?tab=payments', asRole('exec_director'));
    expect(
      await screen.findByText('You can see payments but not record them.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Record payment' })).not.toBeInTheDocument();
  });
});

describe('TreasuryPage, payments journal', () => {
  it('lists the payments of the own chapter with links to the ledger and the receipt', async () => {
    const { container, user } = renderTreasury('/treasury?tab=payments', {
      persona: 'chapter_treasurer',
    });
    const table = await screen.findByRole('table', { name: 'Payments journal' });
    const ledgerLink = within(table).getByRole('link', {
      name: 'Open the ledger of Kalin Lazarov',
    });
    expect(ledgerLink).toHaveAttribute(
      'href',
      expect.stringContaining(`person=${goldenId('990109')}`),
    );
    expect(
      within(table).getAllByRole('link', { name: /^Receipt DM-R-2027-\d{6}$/ }).length,
    ).toBeGreaterThan(0);
    expect(within(table).queryByText('Nayden Ozhekov')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/old debts €\d+\.\d{2} \(kept apart\)/);
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);

    await user.click(ledgerLink);
    expect(await screen.findByRole('dialog', { name: 'Kalin Lazarov' })).toBeInTheDocument();
  });

  it('filters by method and by ledger on the server', async () => {
    const { user } = renderTreasury('/treasury?tab=payments');
    await screen.findByRole('table', { name: 'Payments journal' });
    await user.selectOptions(screen.getByRole('combobox', { name: 'Ledger' }), 'legacy');
    const legacy = await screen.findByRole('table', { name: 'Payments journal' });
    expect(await within(legacy).findByText('Zhelyo', { exact: false })).toBeInTheDocument();
    await waitFor(() =>
      expect(
        within(screen.getByRole('table', { name: 'Payments journal' })).queryByText(
          'Kalin Lazarov',
        ),
      ).not.toBeInTheDocument(),
    );
    await user.selectOptions(screen.getByRole('combobox', { name: 'Ledger' }), '');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Method' }), 'cash');
    const cash = await screen.findByRole('table', { name: 'Payments journal' });
    expect(await within(cash).findByText('Kalin Lazarov')).toBeInTheDocument();
    await waitFor(() =>
      expect(
        within(screen.getByRole('table', { name: 'Payments journal' })).queryByText('Zhelyo', {
          exact: false,
        }),
      ).not.toBeInTheDocument(),
    );
  });

  it('is accessible in Bulgarian', async () => {
    const { container } = renderTreasury('/treasury?tab=payments', { lang: 'bg' });
    expect(await screen.findByRole('table', { name: 'Дневник на плащанията' })).toBeInTheDocument();
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });
});

describe('TreasuryPage, old debts and settings', () => {
  it('lists only the people with old debts', async () => {
    renderTreasury('/treasury?tab=old');
    const table = await screen.findByRole('table', { name: 'Members with old debts' });
    expect(within(table).getByText('Zhelyo', { exact: false })).toBeInTheDocument();
    expect(within(table).queryByText('Boyan Penchev')).not.toBeInTheDocument();
  });

  it('asks the server for the people with old debts, so the pages count them alone', async () => {
    goldenLedger();
    signInAs('sysadmin');
    const old = await createMockDuesRepository().members({ state: 'legacy' });
    expect(old.items.length).toBeGreaterThan(0);
    expect(old.items.every((row) => row.legacyBalanceCents !== null)).toBe(true);
    expect(old.total).toBe(old.items.length);
  });

  it('lets the sysadmin edit the settings and add rates', async () => {
    const { user, container } = renderTreasury('/treasury?tab=settings');
    expect(await screen.findByRole('heading', { name: 'New rates' })).toBeInTheDocument();
    await user.type(screen.getByLabelText('Reminders start on'), '2027-02-01');
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(await screen.findByText('Settings saved.')).toBeInTheDocument();
    expect(auditEntries('dues.settings_set')).toHaveLength(1);
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });

  it('shows other readers the settings read only', async () => {
    renderTreasury('/treasury?tab=settings', asRole('nat_treas'));
    expect(
      await screen.findByText('Only system administrators change these settings.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save settings' })).not.toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Rate history' })).toHaveTextContent('€8.00');
  });
});

describe('treasury route access', () => {
  it('refuses members and parents', () => {
    expect(canAccessRoute(personaSubject('active_member'), 'treasury')).toBe(false);
    expect(canAccessRoute(personaSubject('parent'), 'treasury')).toBe(false);
    expect(canAccessRoute(personaSubject('chapter_treasurer'), 'treasury')).toBe(true);
    expect(canAccessRoute(personaSubject('chapter_chairman'), 'treasury')).toBe(true);
  });
});
