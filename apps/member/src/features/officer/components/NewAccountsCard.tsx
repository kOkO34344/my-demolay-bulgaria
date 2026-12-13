import { useTranslation } from 'react-i18next';

import { useVerificationQueue } from '@/data/hooks';
import { useLocalized } from '@/i18n/public';
import { paths } from '@/lib/routes';

import { WorkspaceCard, type WorkspaceItem } from './WorkspaceCard';

/** New accounts waiting for verification. Names only; no contact data. */
export function NewAccountsCard() {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const query = useVerificationQueue();
  const items: WorkspaceItem[] = (query.data ?? []).map((request) => ({
    id: request.userId,
    to: paths.verification(),
    title: text(request.displayName),
    reason: t('officer.reasons.verify'),
  }));

  return (
    <WorkspaceCard
      id="newAccounts"
      title={t('officer.cards.newAccounts')}
      isPending={query.isPending}
      isError={query.isError}
      error={query.error}
      onRetry={() => void query.refetch()}
      isRetrying={query.isRefetching}
      items={items}
      footer={{
        to: paths.verification(),
        label: t('officer.card.seeAll', { count: items.length }),
      }}
    />
  );
}
