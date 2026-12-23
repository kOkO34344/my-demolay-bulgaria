import { useTranslation } from 'react-i18next';

import { useCan } from '@/auth';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type { RolloutWave, WavePreview } from '@/domain/types/people';
import { useFormatters, useLocalized } from '@/i18n/public';
import { labelKeys } from '@/i18n/labels';
import { cn } from '@/lib/utils';

export interface WaveCardProps {
  wave: RolloutWave;
  /** Counts of the wave (never names); undefined while loading. */
  counts: WavePreview | undefined;
  selected: boolean;
  onPreview: () => void;
  onOpen: () => void;
  onRemind: () => void;
  onClose: () => void;
}

const STATUS_VARIANT = { planned: 'neutral', open: 'success', closed: 'neutral' } as const;

/** One wave: status, planned date and the four counts, with the actions its status allows. */
export function WaveCard({
  wave,
  counts,
  selected,
  onPreview,
  onOpen,
  onRemind,
  onClose,
}: WaveCardProps) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const { date } = useFormatters();
  const canManage = useCan('wave.manage');
  const number = wave.wave;

  const claimed = counts?.alreadyClaimed;
  const invited = counts?.alreadyInvited;
  const waiting =
    counts === undefined
      ? undefined
      : Math.max(0, wave.people - counts.alreadyClaimed - counts.alreadyInvited);
  const stats: { id: string; label: string; value: number | undefined }[] = [
    { id: 'people', label: t('adminWaves.counts.people'), value: wave.people },
    { id: 'claimed', label: t('adminWaves.counts.claimed'), value: claimed },
    { id: 'invited', label: t('adminWaves.counts.invited'), value: invited },
    { id: 'waiting', label: t('adminWaves.counts.waiting'), value: waiting },
  ];

  const dateLine = wave.openedAt
    ? t('adminWaves.openedOn', { date: date(wave.openedAt) })
    : wave.opensOn
      ? t('adminWaves.plannedFor', { date: date(wave.opensOn) })
      : t('adminWaves.noDate');

  return (
    <article
      aria-labelledby={`wave-card-${number}`}
      data-wave={number}
      data-status={wave.status}
      className={cn(
        'flex flex-col gap-4 rounded-lg border bg-card p-4',
        selected && 'border-primary ring-1 ring-primary',
      )}
    >
      <header className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id={`wave-card-${number}`} className="text-base font-semibold">
            {t('adminWaves.waveName', { wave: number })}
          </h3>
          <Badge variant={STATUS_VARIANT[wave.status]}>
            {t(labelKeys.waveStatus(wave.status))}
          </Badge>
        </div>
        <p className="text-sm text-muted-foreground">{text(wave.label)}</p>
        <p className="text-sm text-muted-foreground">{dateLine}</p>
      </header>
      <dl className="grid grid-cols-2 gap-3">
        {stats.map((stat) => (
          <div key={stat.id} className="flex flex-col gap-0.5">
            <dt className="text-xs text-muted-foreground">{stat.label}</dt>
            <dd className="text-xl font-semibold tabular-nums" data-count={stat.id}>
              {stat.value ?? '…'}
            </dd>
          </div>
        ))}
      </dl>
      {wave.status === 'closed' ? (
        <p className="text-sm text-muted-foreground">{t('adminWaves.closedNote')}</p>
      ) : null}
      {canManage ? (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant={selected ? 'secondary' : 'outline'}
            className="min-h-11"
            aria-pressed={selected}
            aria-label={t('adminWaves.actions.previewFor', { wave: number })}
            onClick={onPreview}
          >
            {t('adminWaves.actions.preview')}
          </Button>
          {wave.status !== 'closed' ? (
            <Button
              type="button"
              className="min-h-11"
              aria-label={t('adminWaves.actions.openFor', { wave: number })}
              onClick={onOpen}
            >
              {t('adminWaves.actions.open')}
            </Button>
          ) : null}
          {wave.status === 'open' ? (
            <>
              <Button
                type="button"
                variant="outline"
                className="min-h-11"
                aria-label={t('adminWaves.actions.remindFor', { wave: number })}
                onClick={onRemind}
              >
                {t('adminWaves.actions.remind')}
              </Button>
              <Button
                type="button"
                variant="outline"
                className="min-h-11"
                aria-label={t('adminWaves.actions.closeFor', { wave: number })}
                onClick={onClose}
              >
                {t('adminWaves.actions.close')}
              </Button>
            </>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}
