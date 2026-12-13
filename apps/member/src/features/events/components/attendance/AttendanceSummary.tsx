import { useTranslation } from 'react-i18next';

import { useFormatters } from '@/i18n/public';

import type { AttendanceSummaryCounts } from '../../attendanceForm';

/**
 * Live counts (present, absent, excused, not yet marked, replied going). The region is a polite
 * live region, so the counts and the optional message are announced as the user marks rows.
 */
export function AttendanceSummary({
  counts,
  message,
}: {
  counts: AttendanceSummaryCounts;
  /** A one-off announcement, e.g. "3 people marked absent." */
  message?: string | null;
}) {
  const { t } = useTranslation();
  const { number } = useFormatters();
  const items: Array<[string, number]> = [
    ['present', counts.present],
    ['absent', counts.absent],
    ['excused', counts.excused],
    ['unmarked', counts.unmarked],
    ['going', counts.going],
  ];
  return (
    <section
      role="status"
      aria-label={t('attendance.summary.label')}
      className="rounded-lg border bg-card p-4"
    >
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-5">
        {items.map(([key, value]) => (
          <div key={key} data-testid={`summary-${key}`} className="flex flex-col">
            <dt className="text-sm text-muted-foreground">{t(`attendance.summary.${key}`)}</dt>
            <dd className="font-heading text-2xl font-bold">{number(value)}</dd>
          </div>
        ))}
      </dl>
      {message ? <p className="mt-3 text-sm font-medium">{message}</p> : null}
    </section>
  );
}
