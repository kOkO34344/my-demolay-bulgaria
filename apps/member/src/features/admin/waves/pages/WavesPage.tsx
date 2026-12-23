/**
 * Waves (`/admin/waves`, guard `wave.manage`, the system administrator only): the three rollout
 * waves as cards (status, planned date, counts), a counts-only preview (`?wave=1|2|3`), and the
 * deliberate dialogs to open, remind and close. Nothing is sent without a dialog. Rendered inside
 * AdminLayout, which owns the page <h1>, so this page starts at <h2>.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';

import { useCan } from '@/auth';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { ErrorState } from '@/components/common/ErrorState';
import { PermissionDenied } from '@/components/common/PermissionDenied';
import { PageStack, Section } from '@/components/common/Section';
import { Skeleton } from '@/components/ui/skeleton';
import { useCloseWave, useWavePreview, useWaves } from '@/data/hooks';
import { WAVE_NUMBERS, type WaveNumber, type WaveSendResult } from '@/domain/types/people';

import { OpenWaveDialog } from '../components/OpenWaveDialog';
import { ReminderDialog } from '../components/ReminderDialog';
import { SendResult } from '../components/SendResult';
import { WaveCard } from '../components/WaveCard';
import { WavePreview } from '../components/WavePreview';

type Action = { kind: 'open' | 'remind' | 'close'; wave: WaveNumber };

function parseWave(value: string | null): WaveNumber | null {
  const number = Number(value);
  return (WAVE_NUMBERS as readonly number[]).includes(number) ? (number as WaveNumber) : null;
}

export default function WavesPage() {
  const { t } = useTranslation();
  const allowed = useCan('wave.manage');
  const [params, setParams] = useSearchParams();
  const selected = parseWave(params.get('wave'));
  const waves = useWaves({ enabled: allowed });
  const preview1 = useWavePreview(1, undefined, { enabled: allowed });
  const preview2 = useWavePreview(2, undefined, { enabled: allowed });
  const preview3 = useWavePreview(3, undefined, { enabled: allowed });
  const closeWave = useCloseWave();
  const [action, setAction] = useState<Action | null>(null);
  const [result, setResult] = useState<WaveSendResult | null>(null);

  if (!allowed) return <PermissionDenied />;

  const counts = { 1: preview1.data, 2: preview2.data, 3: preview3.data } as const;
  /** Non-blocking: wave 2 or 3 while the wave before it has nobody signed up. */
  const previousOf = (wave: WaveNumber): WaveNumber | null => {
    if (wave === 1) return null;
    const previous = (wave - 1) as WaveNumber;
    const before = counts[previous];
    return before && before.alreadyClaimed === 0 ? previous : null;
  };
  const select = (wave: WaveNumber) => setParams({ wave: String(wave) }, { replace: true });
  const selectedCounts = selected ? counts[selected] : undefined;
  const actionCounts = action ? counts[action.wave] : undefined;

  return (
    <>
      <Section title={t('nav.admin.waves')} description={t('adminWaves.description')}>
        <PageStack>
          <p role="status" className="text-sm text-muted-foreground">
            {selectedCounts
              ? t('adminWaves.preview.summary', { count: selectedCounts.eligible })
              : ''}
          </p>
          {waves.error ? (
            <ErrorState
              variant="section"
              error={waves.error}
              onRetry={() => void waves.refetch()}
              title={t('adminWaves.loadError')}
            />
          ) : waves.isPending ? (
            <div className="grid gap-4 lg:grid-cols-3">
              {WAVE_NUMBERS.map((n) => (
                <Skeleton key={n} className="h-56 w-full" />
              ))}
            </div>
          ) : (
            <div
              className="grid gap-4 lg:grid-cols-3"
              role="list"
              aria-label={t('adminWaves.cardsHeading')}
            >
              {waves.data.map((wave) => (
                <div key={wave.wave} role="listitem" className="min-w-0">
                  <WaveCard
                    wave={wave}
                    counts={counts[wave.wave]}
                    selected={selected === wave.wave}
                    onPreview={() => select(wave.wave)}
                    onOpen={() => {
                      select(wave.wave);
                      setAction({ kind: 'open', wave: wave.wave });
                    }}
                    onRemind={() => setAction({ kind: 'remind', wave: wave.wave })}
                    onClose={() => setAction({ kind: 'close', wave: wave.wave })}
                  />
                </div>
              ))}
            </div>
          )}
          {selected && selectedCounts ? (
            <WavePreview counts={selectedCounts} previousWave={previousOf(selected)} />
          ) : null}
          {result ? <SendResult result={result} onDismiss={() => setResult(null)} /> : null}
        </PageStack>
      </Section>
      {action?.kind === 'open' && actionCounts ? (
        <OpenWaveDialog
          wave={action.wave}
          counts={actionCounts}
          previousWave={previousOf(action.wave)}
          onClose={() => setAction(null)}
          onDone={setResult}
        />
      ) : null}
      {action?.kind === 'remind' && actionCounts ? (
        <ReminderDialog
          wave={action.wave}
          counts={actionCounts}
          onClose={() => setAction(null)}
          onDone={setResult}
        />
      ) : null}
      {action?.kind === 'close' ? (
        <ConfirmDialog
          open
          onOpenChange={(next) => !next && setAction(null)}
          title={t('adminWaves.close.title', { wave: action.wave })}
          description={t('adminWaves.close.description')}
          variant="destructive"
          confirmLabel={t('adminWaves.close.confirm')}
          pendingLabel={t('adminWaves.close.pending')}
          onConfirm={async () => {
            await closeWave.mutateAsync(action.wave);
            toast.success(t('adminWaves.toasts.closed'));
          }}
        />
      ) : null}
    </>
  );
}
