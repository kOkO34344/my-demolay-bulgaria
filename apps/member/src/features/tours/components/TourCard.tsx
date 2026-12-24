import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/button';
import type { PwaInstallState } from '@/features/shell/pwa/usePwaInstall';

import type { TourCard as TourCardDefinition } from '../tourSets';

/** The body of one card: two short lines. The install card shows the steps for the device. */
export function TourCardBody({
  card,
  pwa,
  formal = false,
}: {
  card: TourCardDefinition;
  /** Parents are addressed with вие in Bulgarian. */
  formal?: boolean;
  pwa: Pick<PwaInstallState, 'platform' | 'canPrompt' | 'promptInstall'>;
}) {
  const { t } = useTranslation();
  if (card.id === 'install') {
    return (
      <div className="flex flex-col gap-3">
        <p>{t(`tours.cards.install.${pwa.platform}${formal ? 'Formal' : ''}`)}</p>
        {pwa.canPrompt ? (
          <Button
            type="button"
            variant="outline"
            className="self-start"
            onClick={() => void pwa.promptInstall()}
          >
            {t('tours.cards.install.now')}
          </Button>
        ) : null}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <p>{t(`tours.cards.${card.id}.line1`)}</p>
      <p className="text-muted-foreground">{t(`tours.cards.${card.id}.line2`)}</p>
    </div>
  );
}
