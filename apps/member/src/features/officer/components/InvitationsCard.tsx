import { useTranslation } from 'react-i18next';

import { useInvitations } from '@/data/hooks';
import { paths } from '@/lib/routes';

import { WorkspaceCard, type WorkspaceItem } from './WorkspaceCard';

/** Invitations that were sent and not yet used. Names only; no email addresses. */
export function InvitationsCard() {
  const { t } = useTranslation();
  const query = useInvitations();
  const items: WorkspaceItem[] = (query.data ?? [])
    .filter((invitation) => invitation.status === 'pending')
    .map((invitation) => ({
      id: invitation.id,
      to: paths.invitations(),
      title: `${invitation.firstName} ${invitation.lastName}`.trim(),
      reason: t('officer.reasons.invitationPending'),
    }));

  return (
    <WorkspaceCard
      id="invitations"
      title={t('officer.cards.invitations')}
      isPending={query.isPending}
      isError={query.isError}
      error={query.error}
      onRetry={() => void query.refetch()}
      isRetrying={query.isRefetching}
      items={items}
      footer={{
        to: paths.invitations(),
        label: t('officer.card.seeAll', { count: items.length }),
      }}
    />
  );
}
