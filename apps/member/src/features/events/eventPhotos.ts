import type { EventView } from '@/domain';

/** The picture shown on a card and at the top of the detail: the first gallery photo, else the decorative image. */
export function eventCover(event: Pick<EventView, 'photos' | 'imageUrl'>): string | null {
  return event.photos[0]?.url ?? event.imageUrl ?? null;
}
