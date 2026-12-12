import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { ConfirmDialog } from '@/components/common';
import { ValidationError } from '@/data/errors';
import { useSetMemberStatus } from '@/data/hooks';
import type { ID } from '@/domain';
import { MIN_REASON_LENGTH, STATUS_REASON_MAX_LENGTH } from '@/domain/schemas';

import { STATUS_ACTION_TARGET, type MemberStatusAction } from '../statusAction';

export interface MemberStatusDialogProps {
  action: MemberStatusAction | null;
  onClose: () => void;
  userId: ID;
  /** Localized display name of the member. */
  name: string;
}

/**
 * Confirmation with a mandatory reason (5 to 300 characters) for every status change. The reason
 * goes to the audit log only; the dialog says so, and warns against personal details.
 */
export function MemberStatusDialog({ action, onClose, userId, name }: MemberStatusDialogProps) {
  const { t } = useTranslation();
  const setStatus = useSetMemberStatus();
  if (!action) return null;

  const confirm = async ({ reason }: { reason: string }) => {
    if (reason.length < MIN_REASON_LENGTH) {
      throw new ValidationError({}, 'members.status.reasonTooShort');
    }
    await setStatus.mutateAsync({ userId, status: STATUS_ACTION_TARGET[action], reason });
    toast.success(t(`members.status.${action}.done`, { name }));
  };

  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t(`members.status.${action}.title`, { name })}
      description={t(`members.status.${action}.description`)}
      confirmLabel={t(`members.actions.${action}`)}
      variant={action === 'suspend' || action === 'expel' ? 'destructive' : 'default'}
      reason={{
        label: t('members.status.reasonLabel'),
        description: t('members.status.reasonHint'),
        maxLength: STATUS_REASON_MAX_LENGTH,
      }}
      onConfirm={confirm}
    >
      <p className="text-muted-foreground">{t('members.status.reasonWarning')}</p>
    </ConfirmDialog>
  );
}
