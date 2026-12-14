import { useTranslation } from 'react-i18next';

import { useAttendanceGaps, useInvalidate } from '@/data/hooks';
import { useFormatters, useLocalized } from '@/i18n/public';
import { paths } from '@/lib/routes';

import { WorkspaceCard, type WorkspaceItem } from './WorkspaceCard';

/** Past events whose attendance sheet has no record yet. */
export function AttendanceGapsCard() {
  const { t } = useTranslation();
  const { pick } = useLocalized();
  const f = useFormatters();
  const invalidate = useInvalidate();
  const query = useAttendanceGaps();
  const items: WorkspaceItem[] = (query.data ?? []).map((event) => {
    const content = pick(event.translations);
    return {
      id: event.id,
      to: paths.eventAttendance(event.id),
      title: content.value?.title ?? event.id,
      lang: content.lang,
      reason: t('officer.reasons.attendance', { date: f.date(event.startsAt) }),
    };
  });

  return (
    <WorkspaceCard
      id="attendance"
      title={t('officer.cards.attendance')}
      isPending={query.isPending}
      isError={query.isError}
      onRetry={() => void invalidate(['events'])}
      items={items}
      footer={{
        to: paths.events({ tab: 'past' }),
        label: t('officer.card.seeAll', { count: items.length }),
      }}
    />
  );
}
