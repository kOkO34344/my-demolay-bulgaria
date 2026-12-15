import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { useReapplyMappings } from '@/data/hooks';

export interface ReapplyDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Re-apply one position code only; omit for every position. */
  positionCode?: string;
}

/**
 * Confirms and runs "Re-apply mappings": the position-derived role of every registry person is
 * recomputed from the current mappings. The result is announced as a toast.
 */
export function ReapplyDialog({ open, onOpenChange, positionCode }: ReapplyDialogProps) {
  const { t } = useTranslation();
  const reapply = useReapplyMappings();

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('accessMappings.reapply.title')}
      description={t('accessMappings.reapply.description')}
      confirmLabel={t('accessMappings.reapply.confirm')}
      pendingLabel={t('accessMappings.reapply.pending')}
      onConfirm={async () => {
        const { changed } = await reapply.mutateAsync(positionCode);
        toast.success(t('accessMappings.reapply.result', { count: changed }));
      }}
    >
      <ul className="list-disc ps-5 text-sm text-muted-foreground">
        <li>{t('accessMappings.reapply.ruleDerived')}</li>
        <li>{t('accessMappings.reapply.ruleManual')}</li>
        <li>{t('accessMappings.reapply.ruleIdentity')}</li>
        <li>{t('accessMappings.reapply.ruleRecorded')}</li>
      </ul>
    </ConfirmDialog>
  );
}
