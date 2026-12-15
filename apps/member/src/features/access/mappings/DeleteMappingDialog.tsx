import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { isConflict } from '@/data/errors';
import { useDeleteMapping, useUpdateMapping } from '@/data/hooks';
import type { PositionRoleMapping } from '@/domain';

import { deactivatedInput } from './mappingForm';

export interface DeleteMappingDialogProps {
  /** The mapping to delete; null keeps the dialog closed. */
  mapping: PositionRoleMapping | null;
  onOpenChange: (open: boolean) => void;
}

/**
 * Deletes a mapping. A mapping that role terms refer to (even ended ones) cannot be deleted: the
 * dialog then explains why and offers "Deactivate instead".
 */
export function DeleteMappingDialog({ mapping, onOpenChange }: DeleteMappingDialogProps) {
  const { t } = useTranslation();
  const remove = useDeleteMapping();
  const update = useUpdateMapping();
  // The mapping that turned out to be in use (kept after the delete dialog closes).
  const [inUse, setInUse] = useState<PositionRoleMapping | null>(null);

  return (
    <>
      <ConfirmDialog
        open={mapping !== null}
        onOpenChange={onOpenChange}
        title={t('accessMappings.delete.title', { code: mapping?.positionCode ?? '' })}
        description={t('accessMappings.delete.description')}
        confirmLabel={t('common.actions.delete')}
        variant="destructive"
        onConfirm={async () => {
          if (!mapping) return;
          try {
            await remove.mutateAsync(mapping.id);
            toast.success(t('accessMappings.toasts.deleted'));
          } catch (caught) {
            if (isConflict(caught) && caught.reasonKey === 'admin.errors.mappingInUse') {
              setInUse(mapping);
              return;
            }
            throw caught;
          }
        }}
      />
      <ConfirmDialog
        open={inUse !== null}
        onOpenChange={(open) => {
          if (!open) setInUse(null);
        }}
        title={t('accessMappings.delete.inUseTitle', { code: inUse?.positionCode ?? '' })}
        description={t('admin.errors.mappingInUse')}
        confirmLabel={t('accessMappings.delete.deactivateInstead')}
        onConfirm={async () => {
          if (!inUse) return;
          await update.mutateAsync({ id: inUse.id, input: deactivatedInput(inUse) });
          toast.success(t('accessMappings.toasts.deactivated'));
        }}
      />
    </>
  );
}
