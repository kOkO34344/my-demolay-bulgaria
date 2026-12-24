import { ChevronDownIcon } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { usePolicy } from '@/auth';
import { useChapters, useCurrentMember, useObligatoryDayEvents } from '@/data/hooks';
import type { ObligatoryDayId } from '@/domain';
import {
  OBLIGATORY_DAYS,
  dayProgress,
  isInSeason,
  overviewRows,
  sofiaYear,
} from '@/domain/rules/obligatoryDays';
import { useIsDesktop } from '@/lib/hooks';
import { clock } from '@/lib/clock';
import { paths } from '@/lib/routes';
import { cn } from '@/lib/utils';

import { ObligatoryDayCard } from './ObligatoryDayCard';
import { ObligatoryDayDialog } from './ObligatoryDayDialog';
import { ObligatoryDaysOverview } from './ObligatoryDaysOverview';

/**
 * The seven obligatory days on the events list: what they are, how far the reader's chapter has
 * come this year, and (for national staff) every chapter's progress. There are no national dates;
 * a chapter marks a day by tagging one of its events. Open on desktop, collapsed on phones.
 */
export function ObligatoryDaysPanel() {
  const { t } = useTranslation();
  const policy = usePolicy();
  const isDesktop = useIsDesktop();
  const [open, setOpen] = useState(isDesktop);
  const [selected, setSelected] = useState<ObligatoryDayId | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const headingId = useId();
  const regionId = useId();

  const now = clock.now();
  const year = sofiaYear(now);
  const events = useObligatoryDayEvents(year);
  const member = useCurrentMember();
  const chapters = useChapters();

  const chapterId = member.data?.chapterId ?? null;
  const chapterIds = useMemo(() => (chapters.data ?? []).map((c) => c.id), [chapters.data]);
  const seesOverview = policy.allowedScopesFor('event.create', chapterIds).national;

  const progress = useMemo(
    () => (chapterId ? dayProgress(events.data ?? [], chapterId, now) : null),
    // `now` changes each render but the minute does not matter here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [events.data, chapterId],
  );
  const rows = useMemo(
    () => (seesOverview ? overviewRows(events.data ?? [], chapters.data ?? [], now) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [seesOverview, events.data, chapters.data],
  );

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-4">
      <h2 id={headingId} className="text-xl">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={regionId}
          onClick={() => setOpen((value) => !value)}
          className="flex min-h-11 w-full items-center justify-between gap-3 rounded-sm text-left focus-ring"
        >
          <span>{t('obligatoryDays.title')}</span>
          <ChevronDownIcon
            aria-hidden="true"
            className={cn(
              'size-5 shrink-0 text-muted-foreground transition-transform',
              open && 'rotate-180',
            )}
          />
        </button>
      </h2>
      <div id={regionId} hidden={!open} className="flex flex-col gap-6">
        {open ? (
          <>
            <p className="max-w-prose text-sm text-muted-foreground">
              {t('obligatoryDays.intro')}{' '}
              <Link
                to={paths.news({ q: t('obligatoryDays.announcementQuery') })}
                className="rounded-sm font-semibold text-foreground underline underline-offset-4 focus-ring"
              >
                {t('obligatoryDays.readAnnouncement')}
              </Link>
            </p>
            <ol
              aria-label={t('obligatoryDays.listLabel')}
              className="grid list-none grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
            >
              {OBLIGATORY_DAYS.map((day) => (
                <ObligatoryDayCard
                  key={day.id}
                  day={day}
                  inSeason={isInSeason(day, now)}
                  progress={progress?.find((p) => p.day === day.id) ?? null}
                  onOpen={() => {
                    setSelected(day.id);
                    setDialogOpen(true);
                  }}
                />
              ))}
            </ol>
            {seesOverview && events.data ? (
              <ObligatoryDaysOverview rows={rows} year={year} />
            ) : null}
          </>
        ) : null}
      </div>
      {selected ? (
        <ObligatoryDayDialog day={selected} open={dialogOpen} onOpenChange={setDialogOpen} />
      ) : null}
    </section>
  );
}
