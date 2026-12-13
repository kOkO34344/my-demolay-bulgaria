import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { Badge } from '@/components/ui/badge';
import type { ObligatoryDayEvent } from '@/domain';
import type { DayProgressState, ObligatoryDay } from '@/domain/rules/obligatoryDays';
import { labelKeys } from '@/i18n/labels';
import { useFormatters } from '@/i18n/public';
import { paths } from '@/lib/routes';

/** One of the seven days: name (the button that opens the dialog), purpose, season badge, progress. */
export function ObligatoryDayCard({
  day,
  inSeason,
  progress,
  onOpen,
}: {
  day: ObligatoryDay;
  inSeason: boolean;
  /** Null when the reader has no chapter: no progress line. */
  progress: { state: DayProgressState; event: ObligatoryDayEvent | null } | null;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  const { date } = useFormatters();
  return (
    <li className="flex h-full min-w-0 flex-col gap-2 rounded-lg border bg-card p-4 shadow-xs">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="font-sans text-base font-bold">
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={onOpen}
            className="rounded-sm text-left underline-offset-4 focus-ring hover:underline"
          >
            {t(labelKeys.obligatoryDay(day.id))}
          </button>
        </h3>
        {inSeason ? <Badge variant="gold">{t('obligatoryDays.inSeason')}</Badge> : null}
      </div>
      <p className="text-sm text-muted-foreground">{t(`obligatoryDays.days.${day.id}.purpose`)}</p>
      {progress ? (
        <p className="mt-auto pt-1 text-sm font-semibold">
          {progress.event && progress.state !== 'none' ? (
            <Link
              to={paths.eventDetail(progress.event.eventId)}
              className="rounded-sm underline underline-offset-4 focus-ring"
            >
              {t(`obligatoryDays.progress.${progress.state}`, {
                date: date(progress.event.startsAt),
              })}
            </Link>
          ) : (
            t('obligatoryDays.progress.none')
          )}
        </p>
      ) : null}
    </li>
  );
}
