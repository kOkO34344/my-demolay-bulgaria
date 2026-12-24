import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { useRemindWave } from '@/data/hooks';
import { WAVE_REMINDER_MAX, WAVE_REMINDER_MIN_DAYS } from '@/domain/rules/waves';
import type { WaveNumber, WavePreview, WaveSendResult } from '@/domain/types/people';

export interface ReminderDialogProps {
  wave: WaveNumber;
  counts: WavePreview;
  onClose: () => void;
  onDone: (result: WaveSendResult) => void;
}

/** Reminders for invited people who have not signed up: three at most, seven days apart. */
export function ReminderDialog({ wave, counts, onClose, onDone }: ReminderDialogProps) {
  const { t } = useTranslation();
  const remind = useRemindWave();
  const none = counts.remindable === 0;

  return (
    <ConfirmDialog
      open
      onOpenChange={(next) => !next && onClose()}
      title={t('adminWaves.remind.title', { wave })}
      description={
        none
          ? t('adminWaves.remind.none')
          : t('adminWaves.remind.description', { count: counts.remindable })
      }
      confirmLabel={t('adminWaves.remind.confirm', { count: counts.remindable })}
      pendingLabel={t('adminWaves.remind.pending')}
      onConfirm={async () => {
        if (none) return;
        const result = await remind.mutateAsync({ wave });
        toast.success(t('adminWaves.toasts.reminded'));
        onDone(result);
      }}
    >
      <p className="text-sm">
        {t('adminWaves.remind.limits', {
          max: WAVE_REMINDER_MAX,
          days: WAVE_REMINDER_MIN_DAYS,
        })}
      </p>
    </ConfirmDialog>
  );
}
