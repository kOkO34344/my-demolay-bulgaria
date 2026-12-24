import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ResponsiveDialog } from '@/components/common/ResponsiveDialog';
import { Button } from '@/components/ui/button';
import type { TourKey } from '@/domain';
import { usePwaInstall } from '@/features/shell/pwa/usePwaInstall';

import { cardTitleKey, type TourCard as TourCardDefinition } from '../tourSets';
import { TourCardBody } from './TourCard';

export interface TourDialogProps {
  /** Address the reader formally (parents). */
  formal?: boolean;
  cards: ReadonlyArray<{ set: TourKey; card: TourCardDefinition }>;
  /** Skip, Done or Open: the shown sets are marked seen by the caller. */
  onFinish: (action: 'skip' | 'done' | 'open', card: TourCardDefinition) => void;
  /** Escape, the close button or a swipe: nothing is marked, so the tour comes back next time. */
  onDismiss: () => void;
}

/**
 * The role tour: a progress line ("2 / 5"), one card at a time, Back and Next, Done on the last card,
 * "Skip" and "Open" (the card's screen). Closing any other way marks nothing.
 */
export function TourDialog({ cards, formal, onFinish, onDismiss }: TourDialogProps) {
  const { t } = useTranslation();
  const pwa = usePwaInstall();
  const [index, setIndex] = useState(0);
  const finished = useRef(false);
  const entry = cards[index];
  const last = index === cards.length - 1;

  if (!entry) return null;
  const { card } = entry;
  const finish = (action: 'skip' | 'done' | 'open') => {
    finished.current = true;
    onFinish(action, card);
  };

  return (
    <ResponsiveDialog
      open
      onOpenChange={(open) => {
        if (!open && !finished.current) onDismiss();
      }}
      title={t(cardTitleKey(card.id))}
      description={
        <span aria-live="polite" data-testid="tour-progress">
          {t('tours.dialog.progress', { current: index + 1, total: cards.length })}
        </span>
      }
      footer={
        <>
          <Button type="button" variant="ghost" onClick={() => finish('skip')}>
            {t('tours.dialog.skip')}
          </Button>
          {index > 0 ? (
            <Button type="button" variant="outline" onClick={() => setIndex(index - 1)}>
              {t('tours.dialog.back')}
            </Button>
          ) : null}
          {card.to ? (
            <Button type="button" variant="outline" onClick={() => finish('open')}>
              {t('tours.dialog.open')}
            </Button>
          ) : null}
          {last ? (
            <Button type="button" onClick={() => finish('done')}>
              {t('tours.dialog.done')}
            </Button>
          ) : (
            <Button type="button" onClick={() => setIndex(index + 1)}>
              {t('tours.dialog.next')}
            </Button>
          )}
        </>
      }
    >
      <TourCardBody card={card} pwa={pwa} formal={formal} />
    </ResponsiveDialog>
  );
}
