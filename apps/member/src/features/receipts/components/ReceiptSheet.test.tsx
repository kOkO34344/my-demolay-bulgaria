import { describe, expect, it } from 'vitest';

import { FOUNDATION_RECEIPT_IDENTITY } from '@/config/foundation';
import type { Receipt } from '@/domain/types/dues';
import { axeViolations, renderWithProviders, screen, summarizeViolations } from '@/test';

import { ReceiptSheet } from './ReceiptSheet';

const RECEIPT: Receipt = {
  paymentId: 'pay-1',
  number: 'DM-R-2027-000007',
  state: 'valid',
  issuedAt: '2027-01-08T10:00:00Z',
  cancelledAt: null,
  amountCents: 2400,
  currency: 'EUR',
  method: 'bank_transfer',
  ledger: 'current',
  purpose: 'dues',
  periodFrom: '2027-01-01',
  periodTo: '2027-03-31',
  reference: 'DM-990101-2027-01',
  receivedOn: '2027-01-07',
  payer: { displayName: { en: 'Asen Mirchev', bg: 'Асен Мирчев' }, demId: '990101' },
  chapterName: { en: 'Fictional Chapter', bg: 'Измислена обител' },
};

function block(lang: 'bg' | 'en'): HTMLElement {
  const el = document.querySelector<HTMLElement>(`section[lang="${lang}"]`);
  if (!el) throw new Error(`no ${lang} block`);
  return el;
}

describe('ReceiptSheet', () => {
  it('prints every field the Accountancy Act asks for, in Bulgarian first and English below', async () => {
    const { container } = renderWithProviders(<ReceiptSheet receipt={RECEIPT} />);
    const sections = [...document.querySelectorAll('section[lang]')].map((s) =>
      s.getAttribute('lang'),
    );
    expect(sections).toEqual(['bg', 'en']);
    for (const lang of ['bg', 'en'] as const) {
      const el = block(lang);
      for (const field of [
        'number',
        'issued',
        'issuer',
        'payer',
        'amount',
        'purpose',
        'period',
        'method',
        'received',
      ]) {
        const row = el.querySelector(`[data-field="${field}"]`);
        expect(row, `${lang} ${field}`).not.toBeNull();
        expect(row?.querySelector('dd')?.textContent?.trim(), `${lang} ${field}`).not.toBe('');
      }
      expect(el).toHaveTextContent(RECEIPT.number);
      expect(el).toHaveTextContent(FOUNDATION_RECEIPT_IDENTITY.legalName);
      expect(el).toHaveTextContent(FOUNDATION_RECEIPT_IDENTITY.registrationNumber);
    }
    expect(block('bg')).toHaveTextContent('ЕИК 207264054');
    expect(block('bg')).toHaveTextContent(/24,00\s€/);
    expect(block('bg')).toHaveTextContent('Членски внос');
    expect(block('bg')).toHaveTextContent('Банков превод');
    expect(block('bg')).toHaveTextContent('Асен Мирчев, DeM ID 990101');
    expect(block('bg')).toHaveTextContent('Не е фактура по ЗДДС.');
    expect(block('en')).toHaveTextContent('€24.00');
    expect(block('en')).toHaveTextContent('Membership dues');
    expect(block('en')).toHaveTextContent('January 2027 – March 2027');
    expect(block('en')).toHaveTextContent('Asen Mirchev, DeM ID 990101');
    expect(block('en')).toHaveTextContent('It is not a VAT invoice.');
    expect(screen.queryByText(/Cancelled/)).not.toBeInTheDocument();
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });

  it('shows the cancelled banner in both languages and keeps the number', () => {
    renderWithProviders(
      <ReceiptSheet
        receipt={{ ...RECEIPT, state: 'cancelled', cancelledAt: '2027-01-09T10:00:00Z' }}
      />,
    );
    expect(screen.getByTestId('receipt-cancelled-bg')).toHaveTextContent('Анулирана на');
    expect(screen.getByTestId('receipt-cancelled-en')).toHaveTextContent('Cancelled on');
    expect(block('en')).toHaveTextContent(RECEIPT.number);
  });

  it('names the old debts and a payment that only made credit', () => {
    renderWithProviders(
      <ReceiptSheet
        receipt={{ ...RECEIPT, purpose: null, periodFrom: null, periodTo: null, ledger: 'current' }}
      />,
    );
    expect(block('en')).toHaveTextContent('Credit for the coming periods');
  });
});
