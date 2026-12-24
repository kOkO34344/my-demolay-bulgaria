import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { useDismissPlaceholder } from '@/data/hooks';
import type { ID } from '@/domain';
import { LIMITS } from '@/domain/schemas/common';

/**
 * "This event does not exist": cancels a placeholder with a reason (1 to 500 characters). The placeholder has no
 * attendees, so nobody is notified. A conflict (someone saved it first) stays in the dialog as text.
 */
export function DismissPlaceholderDialog({
  eventId,
  revision,
  trigger,
  onStart,
  onFailed,
  onDismissed,
}: {
  eventId: ID;
  revision: number;
  trigger: ReactNode;
  /** Runs just before the save and `onFailed` when it is refused, so a screen can tell its own change from another's. */
  onStart?: () => void;
  onFailed?: () => void;
  onDismissed?: () => void;
}) {
  const { t } = useTranslation();
  const dismiss = useDismissPlaceholder();
  return (
    <ConfirmDialog
      trigger={trigger}
      title={t('eventsOpen.fill.dismissDialog.title')}
      description={t('eventsOpen.fill.dismissDialog.description')}
      confirmLabel={t('eventsOpen.fill.dismissDialog.confirm')}
      cancelLabel={t('eventsOpen.fill.dismissDialog.keep')}
      variant="destructive"
      reason={{
        label: t('eventsOpen.fill.dismissDialog.reason'),
        required: true,
        maxLength: LIMITS.reason,
      }}
      onConfirm={async ({ reason }) => {
        onStart?.();
        try {
          await dismiss.mutateAsync({ eventId, reason, revision });
        } catch (caught) {
          onFailed?.();
          throw caught;
        }
        onDismissed?.();
      }}
    />
  );
}
