import { LockKeyholeIcon, LockKeyholeOpenIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { ConfirmDialog } from '@/components/common';
import { Button } from '@/components/ui/button';
import { errorMessageKey } from '@/data/errors';
import { useCloseTicket, useReopenTicket } from '@/data/hooks';
import type { TicketView } from '@/domain';
import { nextTicketStatus } from '@/domain/rules';

/**
 * Close (with a confirmation) or Reopen. Either side may do either; only the moves that
 * `nextTicketStatus` allows are offered. The requester side is used for the check because the
 * transition table is the same for both sides.
 */
export function TicketStatusActions({ ticket }: { ticket: TicketView }) {
  const { t } = useTranslation();
  const close = useCloseTicket();
  const reopen = useReopenTicket();

  if (nextTicketStatus(ticket.status, 'close', 'requester')) {
    return (
      <ConfirmDialog
        trigger={
          <Button variant="outline">
            <LockKeyholeIcon aria-hidden="true" />
            {t('helpdesk.actions.close')}
          </Button>
        }
        title={t('helpdesk.actions.closeTitle')}
        description={t('helpdesk.actions.closeDescription')}
        confirmLabel={t('helpdesk.actions.close')}
        onConfirm={() =>
          close.mutateAsync(ticket.id).then(() => toast.success(t('helpdesk.actions.closed')))
        }
      />
    );
  }
  if (nextTicketStatus(ticket.status, 'reopen', 'requester')) {
    return (
      <Button
        variant="outline"
        disabled={reopen.isPending}
        onClick={() =>
          reopen.mutate(ticket.id, {
            onSuccess: () => toast.success(t('helpdesk.actions.reopened')),
            onError: (error) => {
              const { key, params } = errorMessageKey(error);
              toast.error(t(key, params));
            },
          })
        }
      >
        <LockKeyholeOpenIcon aria-hidden="true" />
        {t('helpdesk.actions.reopen')}
      </Button>
    );
  }
  return null;
}
