import type { Cents, LegacyCurrency, LegacyEntry } from '@/domain/types/dues';

export interface LegacyYearRow {
  year: number;
  chargedCents: Cents;
  paidCents: Cents;
  /** The ledger's own figures (leva before 2026), summed per kind; null when the year has none of that kind. */
  chargedOriginal: { minor: number; currency: LegacyCurrency } | null;
  paidOriginal: { minor: number; currency: LegacyCurrency } | null;
}

export interface LegacySummary {
  opening: LegacyEntry | null;
  years: LegacyYearRow[];
}

function original(entries: LegacyEntry[]): LegacyYearRow['chargedOriginal'] {
  const first = entries[0];
  if (!first) return null;
  // one sheet, one currency per year; a mixed year would show the EUR figure only
  if (entries.some((e) => e.originalCurrency !== first.originalCurrency)) return null;
  return {
    minor: entries.reduce((sum, e) => sum + e.originalMinor, 0),
    currency: first.originalCurrency,
  };
}

/** The old ledger per year (charged and paid, in euro and in the ledger's own currency) and the opening debt. */
export function summarizeLegacy(entries: readonly LegacyEntry[]): LegacySummary {
  const opening = entries.find((e) => e.kind === 'opening') ?? null;
  const years = [...new Set(entries.flatMap((e) => (e.year === null ? [] : [e.year])))].sort();
  return {
    opening,
    years: years.map((year) => {
      const charged = entries.filter((e) => e.year === year && e.kind === 'charge');
      const paid = entries.filter((e) => e.year === year && e.kind === 'payment');
      return {
        year,
        chargedCents: charged.reduce((sum, e) => sum + e.amountCents, 0),
        paidCents: paid.reduce((sum, e) => sum + e.amountCents, 0),
        chargedOriginal: original(charged),
        paidOriginal: original(paid),
      };
    }),
  };
}
