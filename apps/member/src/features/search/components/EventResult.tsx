import { MapPinIcon, MonitorIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { StatusBadge } from '@/components/common/Badges';
import { DateTime } from '@/components/common/DateDisplay';
import type { EventView } from '@/domain';
import { useLocalized } from '@/i18n/public';
import { paths } from '@/lib/routes';

/** One event result: title (the link), date, place name and status. */
export function EventResult({ event }: { event: EventView }) {
  const { t } = useTranslation();
  const { pick, text } = useLocalized();
  const content = pick(event.translations);
  const PlaceIcon = event.location.online ? MonitorIcon : MapPinIcon;
  return (
    <li className="flex min-w-0 flex-col gap-1 px-4 py-3">
      <Link
        to={paths.eventDetail(event.id)}
        lang={content.lang}
        className="w-fit max-w-full rounded-sm font-semibold break-words underline-offset-4 focus-ring hover:underline"
      >
        {content.value?.title}
      </Link>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
        <span>
          <span className="sr-only">{t('search.result.date')}: </span>
          <DateTime value={event.startsAt} format="dateTime" />
        </span>
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <PlaceIcon aria-hidden="true" className="size-4 shrink-0" />
          <span className="sr-only">{t('search.result.place')}: </span>
          <span className="break-words">
            {event.location.online ? t('common.labels.online') : text(event.location.name)}
          </span>
        </span>
        <StatusBadge kind="event" status={event.status} />
      </div>
    </li>
  );
}
