import { useLocation } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { FOUNDATION_PAYMENT_DETAILS } from '@/config/foundation';
import { auditEntries } from '@/data/mock/testing';
import { db } from '@/data/store';
import { bankReference, ibanGroups } from '@/domain/rules/dues';
import { setClock } from '@/lib/clock';
import {
  axeViolations,
  renderWithProviders,
  screen,
  summarizeViolations,
  waitFor,
  within,
  type RenderWithProvidersOptions,
} from '@/test';

import { checkoutNavigation } from '../lib/checkout';
import { claimGolden, goldenLedger, JAN_2027, linkChild } from '../lib/duesTesting';
import DuesPage from './DuesPage';

function LocationProbe() {
  const location = useLocation();
  return <p data-testid="location">{`${location.pathname}${location.search}`}</p>;
}

function renderDues(options: RenderWithProvidersOptions = {}) {
  const { route = '/dues', ...rest } = options;
  return renderWithProviders(
    <>
      <DuesPage />
      <LocationProbe />
    </>,
    {
      route,
      path: '/dues',
      routes: [{ path: '/dues/old', element: <p>Old debts page</p> }],
      ...rest,
    },
  );
}

const memberDemId = () => db.get('members', 'u-member')?.demId as string;

afterEach(() => vi.unstubAllEnvs());

describe('DuesPage, a member', () => {
  it('shows the balance, the January charge, the bank details and the reference', async () => {
    setClock(JAN_2027);
    const { container } = renderDues();
    expect(await screen.findByText('You have dues to pay')).toBeInTheDocument();
    const charges = screen.getByRole('table', { name: 'Charges by period' });
    expect(within(charges).getByText('January 2027')).toBeInTheDocument();
    expect(within(charges).getAllByText('€8.00').length).toBeGreaterThan(0);
    expect(within(charges).getByText('Unpaid')).toBeInTheDocument();
    expect(screen.getByText(ibanGroups(FOUNDATION_PAYMENT_DETAILS.iban))).toBeInTheDocument();
    expect(screen.getByText(bankReference(memberDemId(), '2027-01-01'))).toBeInTheDocument();
    expect(
      screen.getByText(/Use this reference so the Treasurer can match your payment/),
    ).toBeInTheDocument();
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });

  it('copies the reference and announces it', async () => {
    setClock(JAN_2027);
    const { user } = renderDues();
    await user.click(await screen.findByRole('button', { name: 'Copy reference' }));
    expect(await screen.findByText('Payment reference copied.')).toBeInTheDocument();
    expect(await navigator.clipboard.readText()).toBe(bankReference(memberDemId(), '2027-01-01'));
    await user.click(screen.getByRole('button', { name: 'Copy IBAN' }));
    expect(await navigator.clipboard.readText()).toBe(FOUNDATION_PAYMENT_DETAILS.iban);
    expect(screen.getByText('IBAN copied.')).toBeInTheDocument();
  });

  it('changes the plan and records it in the audit log', async () => {
    setClock(JAN_2027);
    const { user } = renderDues();
    const group = await screen.findByRole('radiogroup', { name: 'How often to pay' });
    expect(within(group).getByLabelText('Quarterly: €24.00')).toBeInTheDocument();
    expect(within(group).getByLabelText('Yearly: €96.00')).toBeInTheDocument();
    await user.click(within(group).getByLabelText('Quarterly: €24.00'));
    await user.click(screen.getByRole('button', { name: 'Save plan' }));
    expect(await screen.findByText(/Plan saved: Quarterly from/)).toBeInTheDocument();
    expect(auditEntries('dues.plan_set')).toHaveLength(1);
  });

  it('keeps the card button disabled with the reason while card payment is off', async () => {
    setClock(JAN_2027);
    renderDues();
    const button = await screen.findByRole('button', { name: 'Pay €8.00 by card' });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(
      'Card payment is not available yet. Pay by bank transfer below.',
    );
  });

  it('opens the hosted card page when card payment is on, without sending an amount', async () => {
    vi.stubEnv('VITE_PAYMENTS_STRIPE', 'on');
    setClock(JAN_2027);
    const go = vi.spyOn(checkoutNavigation, 'go').mockImplementation(() => undefined);
    const { user } = renderDues();
    const button = await screen.findByRole('button', { name: 'Pay €8.00 by card' });
    expect(button).toBeEnabled();
    await user.click(button);
    await waitFor(() => expect(go).toHaveBeenCalledTimes(1));
    expect(go.mock.calls[0]?.[0]).toMatch(/^\/dues\?payment=return&session=/);
    expect(auditEntries('dues.checkout_started')).toHaveLength(1);
  });

  it('confirms a card payment after the return from the payment page and clears the address', async () => {
    setClock(JAN_2027);
    renderDues({
      route: '/dues?person=u-member&checkout=success&session=s1',
    });
    expect(
      await screen.findByText('Payment received. We are confirming it with the bank…'),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent('/dues?person=u-member'),
    );
  });

  it('reads the return of the demo mock as a success', async () => {
    setClock(JAN_2027);
    renderDues({ route: '/dues?payment=return&session=s1' });
    expect(
      await screen.findByText('Payment received. We are confirming it with the bank…'),
    ).toBeInTheDocument();
  });

  it('says nothing was charged after a cancelled card payment', async () => {
    setClock(JAN_2027);
    renderDues({ route: '/dues?checkout=cancelled&session=s1' });
    expect(
      await screen.findByText('Card payment cancelled. Nothing was charged.'),
    ).toBeInTheDocument();
  });

  it('says when dues start, before January 2027, and shows no balance', async () => {
    setClock(new Date('2026-11-20T09:00:00Z'));
    const { container } = renderDues();
    expect(await screen.findByText('Dues start in January 2027')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Balance' })).not.toBeInTheDocument();
    expect(screen.getByRole('radiogroup', { name: 'How often to pay' })).toBeInTheDocument();
    expect(screen.getByText(ibanGroups(FOUNDATION_PAYMENT_DETAILS.iban))).toBeInTheDocument();
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });

  it('renders in Bulgarian with euro amounts from Intl', async () => {
    setClock(JAN_2027);
    const { container } = renderDues({ lang: 'bg' });
    expect(await screen.findByText('Имаш вноски за плащане')).toBeInTheDocument();
    expect(screen.getByLabelText('На тримесечие: 24,00 €')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Плати 8,00\s€ с карта$/ })).toBeDisabled();
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });
});

describe('DuesPage, people who owe nothing', () => {
  it('tells a senior there is nothing to pay and links the old debts', async () => {
    goldenLedger();
    const { container } = renderDues({ grants: { memberType: 'senior' } });
    claimGolden('990107', 'u-member');
    expect(await screen.findByText('You owe no dues in the app')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Old debts (2022–2026)' })).toHaveAttribute(
      'href',
      '/dues/old',
    );
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });

  it('tells an advisor that advisors pay through eScribe', async () => {
    setClock(JAN_2027);
    renderDues({ persona: 'chapter_treasurer' });
    expect(
      await screen.findByText('Advisors pay through eScribe, not in the app.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Old debts/ })).not.toBeInTheDocument();
  });

  it('shows an advisor with plain grants the same', async () => {
    setClock(JAN_2027);
    renderDues({ grants: { memberType: 'advisor', roles: [] } });
    expect(
      await screen.findByText('Advisors pay through eScribe, not in the app.'),
    ).toBeInTheDocument();
  });
});

describe('DuesPage, a parent', () => {
  it('sees the child without a selector when there is one child', async () => {
    setClock(JAN_2027);
    renderDues({ persona: 'parent' });
    expect(await screen.findByText('There are dues to pay')).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Child' })).not.toBeInTheDocument();
    const name = db.get('members', 'u-member')?.displayName.en as string;
    expect(screen.getByText(`What ${name} owes, the plan and how to pay.`)).toBeInTheDocument();
  });

  it('switches between two children with a labelled select', async () => {
    setClock(JAN_2027);
    linkChild('u-parent', 'u-officer');
    const { user, container } = renderDues({ persona: 'parent' });
    const select = await screen.findByRole('combobox', { name: 'Child' });
    const officer = db.get('members', 'u-officer')?.displayName.en as string;
    await waitFor(() =>
      expect(within(select).getByRole('option', { name: officer })).toBeInTheDocument(),
    );
    await user.selectOptions(select, 'u-officer');
    expect(
      await screen.findByText(`What ${officer} owes, the plan and how to pay.`),
    ).toBeInTheDocument();
    const demId = db.get('members', 'u-officer')?.demId as string;
    expect(screen.getByText(bankReference(demId, '2027-01-01'))).toBeInTheDocument();
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });

  it('gets the not-found page for someone who is not their child', async () => {
    setClock(JAN_2027);
    renderDues({ persona: 'parent', route: '/dues?person=u-officer' });
    expect(await screen.findByText('Page not found')).toBeInTheDocument();
  });
});
