import { ValidationError } from '@/data/errors';
import type { TourRepository } from '@/data/repositories';
import { db, mockCall, requireSubject } from '@/data/store';
import { TOUR_KEYS, type TourKey } from '@/domain';
import { clock } from '@/lib/clock';

/**
 * Role tours seen — emulated `tours_seen_mine`, `tours_mark_seen` and `tours_reset_mine` (M2g.10).
 * Own record only, no audit row and no notification (self-service interface state).
 *
 * Demo hook (mock only, never part of a Supabase build): when the demo flag `dm.demo.tours` in
 * localStorage is `off`, every key reads as seen, so the end-to-end specs of other features are not
 * covered by the tour dialog. It stores and reads nothing else.
 */
const DEMO_FLAG = 'dm.demo.tours';

function toursSwitchedOff(): boolean {
  try {
    return globalThis.localStorage?.getItem(DEMO_FLAG) === 'off';
  } catch {
    return false;
  }
}

function ordered(keys: Iterable<TourKey>): TourKey[] {
  const set = new Set(keys);
  return [...set].sort();
}

export function createMockTourRepository(): TourRepository {
  const current = (userId: string): TourKey[] => db.get('toursSeen', userId)?.keys ?? [];

  return {
    seen: () =>
      mockCall(() => {
        const subject = requireSubject();
        return toursSwitchedOff() ? ordered(TOUR_KEYS) : ordered(current(subject.userId));
      }),

    markSeen: (keys) =>
      mockCall(() => {
        const subject = requireSubject();
        if (keys.length < 1 || keys.length > 20) {
          throw new ValidationError({ keys: 'toursDb.errors.keyCount' });
        }
        if (keys.some((key) => !(TOUR_KEYS as readonly string[]).includes(key))) {
          throw new ValidationError({ keys: 'toursDb.errors.unknownKey' });
        }
        const next = ordered([...current(subject.userId), ...keys]);
        db.upsert('toursSeen', {
          id: subject.userId,
          userId: subject.userId,
          keys: next,
          updatedAt: clock.nowIso(),
        });
        return next;
      }),

    reset: () =>
      mockCall(() => {
        const subject = requireSubject();
        db.remove('toursSeen', subject.userId);
        // A reset is a request to see the tour: it also lifts the demo switch for this browser.
        try {
          globalThis.localStorage?.removeItem(DEMO_FLAG);
        } catch {
          /* no storage: nothing to lift */
        }
      }),
  };
}
