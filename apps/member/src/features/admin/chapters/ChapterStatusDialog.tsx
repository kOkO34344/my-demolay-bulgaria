import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { useUpdateChapter } from '@/data/hooks';
import type { Chapter } from '@/domain';
import { useLocalized } from '@/i18n/public';

import { chapterToInput } from './chapterForm';

export interface ChapterStatusDialogProps {
  /** The chapter whose status changes; null keeps the dialog closed. */
  chapter: Chapter | null;
  onOpenChange: (open: boolean) => void;
}

/**
 * Deactivate or activate a chapter. The whole input is re-sent with the new status (the image
 * included, unchanged). Members are not moved (decision 16).
 */
export function ChapterStatusDialog({ chapter, onOpenChange }: ChapterStatusDialogProps) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const update = useUpdateChapter();
  const deactivating = chapter?.status === 'active';
  const prefix = deactivating ? 'adminChapters.status.deactivate' : 'adminChapters.status.activate';
  const name = chapter ? text(chapter.name) : '';

  return (
    <ConfirmDialog
      open={chapter !== null}
      onOpenChange={onOpenChange}
      title={t(`${prefix}Title`, { name })}
      description={t(`${prefix}Description`)}
      confirmLabel={t(`${prefix}Confirm`)}
      variant={deactivating ? 'destructive' : 'default'}
      onConfirm={async () => {
        if (!chapter) return;
        const input = {
          ...chapterToInput(chapter),
          status: deactivating ? 'inactive' : 'active',
        } as const;
        await update.mutateAsync({ chapterId: chapter.id, input });
        toast.success(
          t(deactivating ? 'adminChapters.toasts.deactivated' : 'adminChapters.toasts.activated'),
        );
      }}
    />
  );
}
