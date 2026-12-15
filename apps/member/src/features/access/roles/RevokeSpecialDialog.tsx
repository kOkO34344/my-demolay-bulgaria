import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { ScopeBadge } from '@/components/common/Badges';
import { KeyValueList } from '@/components/common/KeyValueList';
import { useRevokeSpecialAssignment } from '@/data/hooks';
import type { SpecialAssignmentView } from '@/domain';
import { labelKeys } from '@/i18n/labels';
import { useLocalized } from '@/i18n/public';

import { ReasonDialog } from './ReasonDialog';

export interface RevokeSpecialDialogProps {
  /** The special assignment to revoke; null keeps the dialog closed. */
  assignment: SpecialAssignmentView | null;
  onOpenChange: (open: boolean) => void;
}

/** Revokes a special permission with a reason. It stops working at once. */
export function RevokeSpecialDialog({ assignment, onOpenChange }: RevokeSpecialDialogProps) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const revoke = useRevokeSpecialAssignment();

  return (
    <ReasonDialog
      open={assignment !== null}
      onOpenChange={onOpenChange}
      formId="revoke-special-form"
      title={t('accessRoles.revoke.title')}
      description={t('accessRoles.revoke.description')}
      confirmLabel={t('accessRoles.revoke.confirm')}
      pendingLabel={t('accessRoles.revoke.pending')}
      summary={
        assignment ? (
          <KeyValueList
            items={[
              {
                id: 'member',
                label: t('accessRoles.columns.member'),
                value: text(assignment.member.displayName),
              },
              {
                id: 'permission',
                label: t('accessRoles.columns.permission'),
                value: t(labelKeys.permission(assignment.permission)),
              },
              {
                id: 'scope',
                label: t('accessRoles.columns.scope'),
                value: <ScopeBadge scope={assignment.scope} />,
              },
            ]}
          />
        ) : null
      }
      notes={<p className="text-sm text-muted-foreground">{t('accessRoles.revoke.notes')}</p>}
      onConfirm={(reason) => revoke.mutateAsync({ id: assignment?.id ?? '', reason })}
      onDone={() => toast.success(t('accessRoles.toasts.revoked'))}
    />
  );
}
