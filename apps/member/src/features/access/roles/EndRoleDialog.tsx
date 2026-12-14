import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { RoleBadge, ScopeBadge } from '@/components/common/Badges';
import { KeyValueList } from '@/components/common/KeyValueList';
import { useChapterName } from '@/components/common/useChapterName';
import { useRemoveRole } from '@/data/hooks';
import type { RoleAssignmentView } from '@/domain';
import { useLocalized } from '@/i18n/public';

import { ReasonDialog } from './ReasonDialog';

export interface EndRoleDialogProps {
  /** The role to end; null keeps the dialog closed. */
  assignment: RoleAssignmentView | null;
  onOpenChange: (open: boolean) => void;
}

/** Ends one manual role with a reason. The member is notified and the history is kept. */
export function EndRoleDialog({ assignment, onOpenChange }: EndRoleDialogProps) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const chapterName = useChapterName();
  const remove = useRemoveRole();

  return (
    <ReasonDialog
      open={assignment !== null}
      onOpenChange={onOpenChange}
      formId="end-role-form"
      title={t('accessRoles.end.title')}
      description={t('accessRoles.end.description')}
      confirmLabel={t('accessRoles.end.confirm')}
      pendingLabel={t('accessRoles.end.pending')}
      summary={
        assignment ? (
          <KeyValueList
            items={[
              {
                id: 'member',
                label: t('accessRoles.columns.member'),
                value: (
                  <span>
                    {text(assignment.member.displayName)}
                    {assignment.memberChapterId
                      ? ` · ${chapterName(assignment.memberChapterId) ?? ''}`
                      : ''}
                  </span>
                ),
              },
              {
                id: 'role',
                label: t('accessRoles.columns.role'),
                value: <RoleBadge role={assignment.role} />,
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
      notes={<p className="text-sm text-muted-foreground">{t('accessRoles.end.notes')}</p>}
      onConfirm={(reason) => remove.mutateAsync({ assignmentId: assignment?.id ?? '', reason })}
      onDone={() => toast.success(t('accessRoles.toasts.ended'))}
    />
  );
}
