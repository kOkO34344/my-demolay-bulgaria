import { ChevronLeftIcon, ChevronRightIcon, XIcon } from 'lucide-react';
import { useCallback, useRef, useState, type KeyboardEvent, type TouchEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { Section } from '@/components/common/Section';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import type { EventPhoto } from '@/domain';
import { useLocalized } from '@/i18n/public';

const SWIPE_DISTANCE = 50;

/**
 * Photo grid of an event with a full-screen viewer. The grid is a list of buttons (each named "Open photo 2 of 6"); the
 * viewer is a modal dialog: left and right arrow keys, the two arrow buttons and a horizontal swipe change the photo,
 * Escape or the close button leave it and focus returns to the photo that was opened.
 */
export function EventPhotoGallery({
  photos,
  eventTitle,
}: {
  photos: EventPhoto[];
  eventTitle: string;
}) {
  const { t } = useTranslation();
  const [current, setCurrent] = useState<number | null>(null);
  const openers = useRef(new Map<number, HTMLButtonElement>());
  const lastOpened = useRef<number>(0);
  const touchStartX = useRef<number | null>(null);
  const total = photos.length;

  const step = useCallback(
    (by: number) => setCurrent((index) => (index === null ? index : (index + by + total) % total)),
    [total],
  );

  if (total === 0) return null;
  const photo = current === null ? null : photos[current];

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      step(-1);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      step(1);
    }
  };
  const onTouchEnd = (event: TouchEvent) => {
    const start = touchStartX.current;
    touchStartX.current = null;
    const end = event.changedTouches[0]?.clientX;
    if (start === null || end === undefined || Math.abs(end - start) < SWIPE_DISTANCE) return;
    step(end < start ? 1 : -1);
  };

  return (
    <Section
      title={t('eventPhotos.gallery.title')}
      description={t('eventPhotos.gallery.count', { count: total })}
      headingLevel={2}
    >
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
        {photos.map((item, index) => (
          <li key={item.id}>
            <button
              type="button"
              ref={(node) => {
                if (node) openers.current.set(index, node);
                else openers.current.delete(index);
              }}
              aria-label={t('eventPhotos.gallery.open', { index: index + 1, total })}
              onClick={() => {
                lastOpened.current = index;
                setCurrent(index);
              }}
              className="group relative block aspect-[4/3] w-full overflow-hidden rounded-md bg-muted focus-ring"
            >
              <img
                src={item.url}
                alt=""
                loading="lazy"
                className="size-full object-cover transition-transform duration-200 group-hover:scale-105 motion-reduce:transition-none"
              />
            </button>
          </li>
        ))}
      </ul>

      <Dialog open={current !== null} onOpenChange={(open) => !open && setCurrent(null)}>
        <DialogContent
          showCloseButton={false}
          onKeyDown={onKeyDown}
          onTouchStart={(event) => {
            touchStartX.current = event.touches[0]?.clientX ?? null;
          }}
          onTouchEnd={onTouchEnd}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            openers.current.get(lastOpened.current)?.focus();
          }}
          className="inset-0 top-0 left-0 grid h-dvh max-h-none w-screen max-w-none translate-x-0 translate-y-0 grid-rows-[auto_minmax(0,1fr)_auto] gap-0 rounded-none border-0 bg-black p-0 text-white sm:inset-0 sm:top-0 sm:left-0 sm:h-dvh sm:max-h-none sm:max-w-none sm:translate-x-0 sm:translate-y-0 sm:rounded-none sm:border-0 sm:p-0"
        >
          <DialogTitle className="sr-only">
            {t('eventPhotos.viewer.title', { index: (current ?? 0) + 1, total })}
          </DialogTitle>
          <DialogDescription className="sr-only">
            {t('eventPhotos.viewer.description')}
          </DialogDescription>
          <div className="flex items-center justify-between px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-2">
            <p aria-live="polite" className="text-sm tabular-nums">
              {t('eventPhotos.viewer.counter', { index: (current ?? 0) + 1, total })}
            </p>
            <DialogClose asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('common.actions.close')}
                className="text-white hover:bg-white/15 hover:text-white"
              >
                <XIcon aria-hidden="true" />
              </Button>
            </DialogClose>
          </div>
          <div className="relative flex min-h-0 items-center justify-center px-2">
            {photo ? (
              <img
                src={photo.url}
                alt={t('eventPhotos.viewer.alt', {
                  index: (current ?? 0) + 1,
                  total,
                  event: eventTitle,
                })}
                className="max-h-full max-w-full object-contain"
              />
            ) : null}
            {total > 1 ? (
              <>
                <Button
                  variant="ghost"
                  size="icon-lg"
                  aria-label={t('eventPhotos.viewer.previous')}
                  onClick={() => step(-1)}
                  className="absolute top-1/2 left-2 -translate-y-1/2 bg-black/50 text-white hover:bg-white/20 hover:text-white"
                >
                  <ChevronLeftIcon aria-hidden="true" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-lg"
                  aria-label={t('eventPhotos.viewer.next')}
                  onClick={() => step(1)}
                  className="absolute top-1/2 right-2 -translate-y-1/2 bg-black/50 text-white hover:bg-white/20 hover:text-white"
                >
                  <ChevronRightIcon aria-hidden="true" />
                </Button>
              </>
            ) : null}
          </div>
          <PhotoCaption photo={photo} />
        </DialogContent>
      </Dialog>
    </Section>
  );
}

function PhotoCaption({ photo }: { photo: EventPhoto | null | undefined }) {
  const { text } = useLocalized();
  const caption = photo ? text(photo.caption) : '';
  return (
    <p className="min-h-6 px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] text-center text-sm text-white/85">
      {caption}
    </p>
  );
}
