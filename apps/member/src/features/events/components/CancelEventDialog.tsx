import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { useCancelEvent } from '@/data/hooks';
import { LIMITS } from '@/domain/schemas/common';

/**
 * Cancels a published event. The reason (1 to 500 characters) is required and is shown to the
 * people who replied going or maybe. A rejection from the repository stays in the dialog as text.
 */
export function CancelEventDialog({
  eventId,
  trigger,
  onCancelled,
}: {
  eventId: string;
  trigger: ReactNode;
  onCancelled?: () => void;
}) {
  const { t } = useTranslation();
  const cancel = useCancelEvent();
  return (
    <ConfirmDialog
      trigger={trigger}
      title={t('eventEditor.cancelDialog.title')}
      description={t('eventEditor.cancelDialog.description')}
      confirmLabel={t('eventEditor.actions.cancelEvent')}
      cancelLabel={t('eventEditor.cancelDialog.keep')}
      variant="destructive"
      reason={{
        label: t('eventEditor.cancelDialog.reason'),
        required: true,
        maxLength: LIMITS.reason,
      }}
      onConfirm={async ({ reason }) => {
        await cancel.mutateAsync({ eventId, reason });
        onCancelled?.();
      }}
    />
  );
}
