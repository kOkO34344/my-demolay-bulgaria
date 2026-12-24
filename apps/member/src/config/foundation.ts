/**
 * The Foundation's payment details and receipt identity (M2f). Nothing else in the code names the IBAN (a test greps `src`);
 * the bank name lives in i18n under `dues.bank.unicredit`. Pure TypeScript: no React.
 */

export const FOUNDATION_PAYMENT_DETAILS = {
  holder: 'Фондация „Дьо Моле България“',
  iban: 'BG88UNCR70001525218144',
  bic: 'UNCRBGSF',
  bankKey: 'dues.bank.unicredit',
} as const;

/** Who issues the receipts (the legal entity of the Foundation, as the owner gave it on 2026-12-23). */
export const FOUNDATION_RECEIPT_IDENTITY = {
  legalName: 'Фондация „Дьо Моле България“',
  registrationLabel: 'ЕИК',
  registrationNumber: '207264054',
  address: {
    city: 'гр. София',
    postalCode: '1680',
    district: 'р-н Красно село',
    neighbourhood: 'ж.к. Борово',
    street: 'ул. Невестина скала № 16',
  },
} as const;

/** The address on one line, the way a receipt prints it. */
export function foundationAddressLine(): string {
  const a = FOUNDATION_RECEIPT_IDENTITY.address;
  return `${a.city}, п.к. ${a.postalCode}, ${a.district}, ${a.neighbourhood}, ${a.street}`;
}

export type CardPaymentState = 'off' | 'on';

/**
 * Whether the card button may be offered: the build switch `VITE_PAYMENTS_STRIPE` (`on` or `off`) AND the server's say
 * (`paymentProvider` of the overview). The server is the authority; the switch only turns the button off earlier.
 */
export function cardPaymentsAvailable(
  buildSwitch: string | undefined,
  serverProvider: 'ready' | 'disabled',
): boolean {
  return buildSwitch === 'on' && serverProvider === 'ready';
}

/** The build switch as the app reads it. */
export function cardPaymentsBuildSwitch(): CardPaymentState {
  return import.meta.env.VITE_PAYMENTS_STRIPE === 'on' ? 'on' : 'off';
}
