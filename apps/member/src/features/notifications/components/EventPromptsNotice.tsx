import { ClipboardListIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { usePolicy } from '@/auth';
import { InfoNotice } from '@/components/common/InfoNotice';
import { useEventPrompts } from '@/data/hooks';
import { paths } from '@/lib/routes';

/**
 * For officers who may complete placeholder events (M2i): how many wait, on the notifications page. It is a count here
 * and not in the bell's badge, which counts unread notifications only.
 */
export function EventPromptsNotice() {
  const { t } = useTranslation();
  const policy = usePolicy();
  const allowed = policy.canAccessRoute('eventsFill');
  const query = useEventPrompts({ enabled: allowed });
  const total = query.data?.total ?? 0;
  if (!allowed || total === 0) return null;
  return (
    <InfoNotice
      tone="neutral"
      icon={ClipboardListIcon}
      action={
        <Link
          to={paths.eventsFill()}
          className="font-bold text-primary underline-offset-4 focus-ring hover:underline"
        >
          {t('eventsOpen.notice.open')}
        </Link>
      }
    >
      {t('eventsOpen.notice.prompts', { count: total })}
    </InfoNotice>
  );
}
