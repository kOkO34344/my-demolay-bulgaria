import type { DuesCharge } from '@/domain/types/dues';
import { formatMonthYear, type Locale } from '@/i18n/public';

/** "January 2027" for a month, "January – March 2027" for a quarter, "2027" for a year. */
export function periodLabel(
  charge: Pick<DuesCharge, 'periodStart' | 'periodEnd' | 'cadence' | 'monthsCharged'>,
  lang: Locale,
): string {
  const start = `${charge.periodStart}T12:00:00Z`;
  const end = `${charge.periodEnd}T12:00:00Z`;
  if (charge.periodStart.slice(0, 7) === charge.periodEnd.slice(0, 7))
    return formatMonthYear(start, lang);
  if (
    charge.cadence === 'yearly' &&
    charge.periodStart.endsWith('-01-01') &&
    charge.periodEnd.endsWith('-12-31')
  )
    return charge.periodStart.slice(0, 4);
  return `${formatMonthYear(start, lang)} – ${formatMonthYear(end, lang)}`;
}
