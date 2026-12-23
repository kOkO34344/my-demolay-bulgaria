import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { InfoNotice } from '@/components/common/InfoNotice';
import { useOpenWave } from '@/data/hooks';
import { WAVE_BATCH_MAX } from '@/domain/rules/waves';
import type { WaveNumber, WavePreview, WaveSendResult } from '@/domain/types/people';

export interface OpenWaveDialogProps {
  wave: WaveNumber;
  /** The counts shown, from the preview. */
  counts: WavePreview;
  previousWave?: WaveNumber | null;
  onClose: () => void;
  onDone: (result: WaveSendResult) => void;
}

/**
 * The deliberate second step of opening a wave: repeats what will happen and asks for the wave
 * number to be typed. Nothing is sent without it. The mutation is idempotent per attempt, and the
 * dialog stays pending (the confirm button off) while it runs, so a double click sends once.
 */
export function OpenWaveDialog({
  wave,
  counts,
  previousWave,
  onClose,
  onDone,
}: OpenWaveDialogProps) {
  const { t } = useTranslation();
  const open = useOpenWave();
  const links = Math.min(counts.eligible, WAVE_BATCH_MAX);

  return (
    <ConfirmDialog
      open
      onOpenChange={(next) => !next && onClose()}
      title={t('adminWaves.open.title', { wave })}
      description={
        counts.eligible > 0
          ? t('adminWaves.open.description', { count: links })
          : t('adminWaves.open.none')
      }
      confirmationText={String(wave)}
      confirmLabel={t('adminWaves.open.confirm', { count: links })}
      pendingLabel={t('adminWaves.open.pending')}
      onConfirm={async () => {
        if (counts.eligible === 0) return;
        const result = await open.mutateAsync({ wave });
        toast.success(t('adminWaves.toasts.opened'));
        onDone(result);
      }}
    >
      <div className="flex flex-col gap-3 text-sm">
        {previousWave ? (
          <InfoNotice tone="warning">
            {t('adminWaves.previousNotClaimed', { previous: previousWave })}
          </InfoNotice>
        ) : null}
        <p>
          {t('adminWaves.open.skipNote', {
            withoutEmail: counts.withoutEmail,
            invited: counts.alreadyInvited,
            claimed: counts.alreadyClaimed,
          })}
        </p>
        {counts.minorsAmongEligible > 0 ? (
          <p>{t('adminWaves.open.minorsNote', { count: counts.minorsAmongEligible })}</p>
        ) : null}
        {counts.eligible > WAVE_BATCH_MAX ? (
          <p>{t('adminWaves.open.tooMany', { max: WAVE_BATCH_MAX })}</p>
        ) : null}
      </div>
    </ConfirmDialog>
  );
}
