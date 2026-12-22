import { useTranslation } from 'react-i18next';

import type { PostPhoto } from '@/domain';
import { cn } from '@/lib/utils';

import { usePhotoAlt } from './photoAlt';

/**
 * The photos of a post: one photo spans the width; more form a two-column grid with the first one
 * wide. Each image carries its description as alt text in the language it is written in.
 */
export function PostPhotos({
  photos: allPhotos,
  className,
}: {
  photos: PostPhoto[];
  className?: string;
}) {
  const { t } = useTranslation();
  // A photo the reader may not sign has no URL; nothing is shown for it.
  const photos = allPhotos.filter((photo) => photo.src !== '');
  const altOf = usePhotoAlt();
  if (photos.length === 0) return null;
  return (
    <ul
      aria-label={t('news.detail.photos')}
      className={cn('grid gap-2 sm:gap-3', photos.length > 1 && 'grid-cols-2', className)}
    >
      {photos.map((photo, index) => {
        const { alt, lang } = altOf(photo);
        return (
          <li
            key={photo.id}
            className={cn(photos.length > 1 && index === 0 && 'col-span-2')}
            aria-label={t('news.detail.photoOf', { index: index + 1, count: photos.length })}
          >
            <img
              src={photo.src}
              alt={alt}
              lang={lang}
              width={photo.width}
              height={photo.height}
              loading="lazy"
              decoding="async"
              className={cn(
                'w-full rounded-lg bg-muted object-cover',
                index === 0 ? 'aspect-[16/10]' : 'aspect-square',
              )}
            />
          </li>
        );
      })}
    </ul>
  );
}
