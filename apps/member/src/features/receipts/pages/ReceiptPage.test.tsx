import { describe, expect, it, vi } from 'vitest';

import { goldenId } from '@/data/mock/seed/duesGolden';
import { loadState } from '@/data/mock/services/dues';
import { createMockDuesRepository } from '@/data/mock/repositories/duesRepository';
import { signInAs } from '@/data/mock/testing';
import type { DemoPersonaId } from '@/domain';
import { claimGolden, goldenLedger } from '@/features/dues/lib/duesTesting';
import { axeViolations, renderWithProviders, screen, summarizeViolations } from '@/test';

import ReceiptPage from './ReceiptPage';

/** The id of the golden payment of `demId`. */
function paymentOf(demId: string): string {
  const payment = loadState().payments.find((p) => p.subjectId === goldenId(demId));
  if (!payment) throw new Error(`no payment for ${demId}`);
  return payment.id;
}

function renderReceipt(paymentId: string, persona: DemoPersonaId, lang: 'en' | 'bg' = 'en') {
  return renderWithProviders(<ReceiptPage />, {
    route: `/dues/receipt/${paymentId}`,
    path: '/dues/receipt/:paymentId',
    persona,
    lang,
  });
}

describe('ReceiptPage', () => {
  it('shows the payer the numbered receipt in both languages and prints it', async () => {
    goldenLedger();
    claimGolden('990101', 'u-member');
    const id = paymentOf('990101');
    const number = loadState().receipts.find((r) => r.paymentId === id)?.number as string;
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    const { user, container } = renderReceipt(id, 'active_member');
    expect(
      await screen.findByRole('heading', { level: 2, name: 'Разписка за плащане' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Payment receipt' })).toBeInTheDocument();
    expect(screen.getAllByText(number).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('€8.00')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Print or save as PDF' }));
    expect(print).toHaveBeenCalledTimes(1);
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });

  it('keeps the number of a voided payment and shows it cancelled', async () => {
    goldenLedger();
    claimGolden('990101', 'u-member');
    const id = paymentOf('990101');
    signInAs('sysadmin');
    await createMockDuesRepository().voidPayment(id, 'Recorded twice by mistake');
    renderReceipt(id, 'active_member');
    expect(await screen.findByTestId('receipt-cancelled-en')).toHaveTextContent('Cancelled on');
    expect(screen.getByTestId('receipt-cancelled-bg')).toHaveTextContent('Анулирана');
  });

  it("lets a parent open the child's receipt", async () => {
    goldenLedger();
    claimGolden('990101', 'u-member');
    renderReceipt(paymentOf('990101'), 'parent');
    expect(
      await screen.findByRole('heading', { level: 2, name: 'Payment receipt' }),
    ).toBeInTheDocument();
  });

  it('shows another family the not-found page', async () => {
    goldenLedger();
    claimGolden('990101', 'u-member');
    renderReceipt(paymentOf('990101'), 'chapter_secretary');
    expect(await screen.findByText('Page not found')).toBeInTheDocument();
  });

  it("lets a chapter Treasurer open the own chapter's receipts only", async () => {
    goldenLedger();
    const own = renderReceipt(paymentOf('990101'), 'chapter_treasurer');
    expect(
      await screen.findByRole('heading', { level: 2, name: 'Payment receipt' }),
    ).toBeInTheDocument();
    own.unmount();
    renderReceipt(paymentOf('990120'), 'chapter_treasurer');
    expect(await screen.findByText('Page not found')).toBeInTheDocument();
  });

  it('is accessible in Bulgarian', async () => {
    goldenLedger();
    const { container } = renderReceipt(paymentOf('990107'), 'sysadmin', 'bg');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Разписка за плащане' }),
    ).toBeInTheDocument();
    expect(await screen.findAllByText('Стари задължения (2022–2026)')).not.toHaveLength(0);
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });
});
