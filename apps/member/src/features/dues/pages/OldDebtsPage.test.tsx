import { describe, expect, it } from 'vitest';

import { createMockDuesRepository } from '@/data/mock/repositories/duesRepository';
import { signInAs } from '@/data/mock/testing';
import { setClock } from '@/lib/clock';
import {
  axeViolations,
  renderWithProviders,
  screen,
  summarizeViolations,
  within,
  type RenderWithProvidersOptions,
} from '@/test';

import { claimGolden, goldenLedger, JAN_2027 } from '../lib/duesTesting';
import { formatCents } from '../lib/money';
import OldDebtsPage from './OldDebtsPage';

function renderOld(options: RenderWithProvidersOptions = {}) {
  return renderWithProviders(<OldDebtsPage />, {
    route: '/dues/old',
    path: '/dues/old',
    ...options,
  });
}

/** The golden senior 990107 (old ledger: an opening debt and two years, one in leva) as the demo member's account. */
function seniorWithOldDebts() {
  goldenLedger();
  const session = renderOld({ grants: { memberType: 'senior' } });
  claimGolden('990107', 'u-member');
  return session;
}

describe('OldDebtsPage', () => {
  it('shows the old ledger with its actual numbers, apart from the dues', async () => {
    const { container } = seniorWithOldDebts();
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Old debts (2022–2026)' }),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(/kept apart from the dues that start in January 2027/),
    ).toBeInTheDocument();

    signInAs('active_member');
    const expected = (await createMockDuesRepository().myOverview()).balances.legacy;
    expect(expected).not.toBeNull();
    expect(screen.getByText(formatCents(expected?.balanceCents ?? 0, 'en'))).toBeInTheDocument();

    const years = screen.getByRole('table', { name: 'Due and paid per year' });
    const y2025 = within(years).getByRole('row', { name: /2025/ });
    // 60.00 leva due in 2025, shown in euro with the ledger's own figure beside it
    expect(within(y2025).getByText(/\(BGN 60\.00 in the ledger\)/)).toBeInTheDocument();
    expect(within(years).getByRole('row', { name: /2026/ })).toHaveTextContent('€48.00');
    expect(screen.getByText(/Opening debt/).parentElement).toHaveTextContent(
      'BGN 30.00 in the ledger',
    );
    // the payment made since the ledger, on the old debts
    expect(screen.getByRole('table', { name: 'Payments received' })).toHaveTextContent('€15.00');
    // the transfer reference of the old debts
    expect(screen.getByText('DM-990107-OLD')).toBeInTheDocument();
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });

  it('renders in Bulgarian with leva and euro from Intl', async () => {
    goldenLedger();
    const { container } = renderOld({ grants: { memberType: 'senior' }, lang: 'bg' });
    claimGolden('990107', 'u-member');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Стари задължения (2022–2026)' }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole('table', { name: 'Дължимо и платено по години' }),
    ).toHaveTextContent(/60,00\sлв\./);
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });

  it('says so when there are no old debts', async () => {
    setClock(JAN_2027);
    renderOld();
    expect(await screen.findByText('You have no old debts.')).toBeInTheDocument();
  });
});
