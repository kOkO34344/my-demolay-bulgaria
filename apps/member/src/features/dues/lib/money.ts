import { useMemo } from 'react';

import type { Cents, LegacyCurrency } from '@/domain/types/dues';
import { formatNumber, useLocale, type Locale } from '@/i18n/public';

/**
 * Money on screen (R1): whole cents in, `Intl.NumberFormat` currency text out ("8,00 €" in Bulgarian, "€8.00" in
 * English). The only division is the one Intl needs for display; no amount is ever computed from the result.
 */
export function formatCents(cents: Cents, lang: Locale, currency: 'EUR' | LegacyCurrency = 'EUR') {
  return formatNumber(cents / 100, lang, { style: 'currency', currency });
}

/** Money formatters bound to the active language. */
export function useMoney() {
  const { lang } = useLocale();
  return useMemo(
    () => ({
      eur: (cents: Cents) => formatCents(cents, lang),
      /** An amount of the old ledger in the ledger's own currency (leva before 2026). */
      original: (minor: number, currency: LegacyCurrency) => formatCents(minor, lang, currency),
    }),
    [lang],
  );
}
