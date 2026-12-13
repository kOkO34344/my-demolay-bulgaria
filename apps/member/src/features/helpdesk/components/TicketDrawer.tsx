import { useTranslation } from 'react-i18next';

import {
  DetailSkeleton,
  ErrorState,
  NotFoundState,
  SideDrawer,
  StatusBadge,
} from '@/components/common';
import { isNotFound } from '@/data/errors';
import { useTicket } from '@/data/hooks';

import { ReplyForm } from './ReplyForm';
import { TicketStatusActions } from './TicketStatusActions';
import { TicketThread } from './TicketThread';

export interface TicketDrawerProps {
  /** The `?ticket=` id, or null when the drawer is closed. */
  ticketId: string | null;
  onClose: () => void;
}

/**
 * The thread of one ticket, opened by `?ticket=<id>` so Back closes it and notification links land
 * on it. An id the caller may not read shows the not-found state, nothing about its existence.
 */
export function TicketDrawer({ ticketId, onClose }: TicketDrawerProps) {
  const { t } = useTranslation();
  const query = useTicket(ticketId);
  const ticket = query.data;

  return (
    <SideDrawer
      open={!!ticketId}
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={ticket ? ticket.subject : t('helpdesk.drawer.title')}
      description={t('helpdesk.drawer.description')}
      meta={ticket ? <StatusBadge kind="ticket" status={ticket.status} /> : null}
      footer={ticket ? <TicketStatusActions ticket={ticket} /> : null}
    >
      {query.isPending && ticketId ? (
        <DetailSkeleton />
      ) : query.isError && isNotFound(query.error) ? (
        <NotFoundState
          variant="inline"
          title={t('helpdesk.drawer.notFoundTitle')}
          description={t('helpdesk.drawer.notFoundDescription')}
        />
      ) : query.isError ? (
        <ErrorState
          error={query.error}
          onRetry={() => void query.refetch()}
          isRetrying={query.isRefetching}
          variant="inline"
        />
      ) : ticket ? (
        <div className="flex flex-col gap-6">
          <TicketThread ticket={ticket} />
          <ReplyForm ticket={ticket} />
        </div>
      ) : null}
    </SideDrawer>
  );
}
