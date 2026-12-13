import { useTranslation } from 'react-i18next';

import { useTicketQueueCounts } from '@/data/hooks';
import { paths } from '@/lib/routes';

import { WorkspaceCard } from './WorkspaceCard';

/** Open tickets are the count; answered ones are shown next to it. */
export function HelpdeskQueueCard() {
  const { t } = useTranslation();
  const query = useTicketQueueCounts();
  const open = query.data?.open ?? 0;
  const answered = query.data?.answered ?? 0;

  return (
    <WorkspaceCard
      id="helpdesk"
      title={t('officer.cards.helpdesk')}
      isPending={query.isPending}
      isError={query.isError}
      error={query.error}
      onRetry={() => void query.refetch()}
      isRetrying={query.isRefetching}
      count={open}
      footer={{ to: paths.helpdeskQueue(), label: t('officer.card.openQueue') }}
    >
      <ul className="flex flex-col gap-1 text-sm">
        <li>{t('officer.helpdesk.open', { count: open })}</li>
        <li className="text-muted-foreground">
          {t('officer.helpdesk.answered', { count: answered })}
        </li>
      </ul>
    </WorkspaceCard>
  );
}
