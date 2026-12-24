import type { TourKey } from '@/domain';

/** Which role tours the signed-in person has seen (M2g.10). Own rows only; no audit, no notification. */
export interface TourRepository {
  /** POST /api/v1/tours/seen/me — the keys already seen. */
  seen(): Promise<TourKey[]>;

  /**
   * PUT /api/v1/tours/seen/me — marks 1 to 20 keys seen (a repeat is a no-op); returns every seen key.
   * @throws ValidationError for a key outside the allowlist or an empty list.
   */
  markSeen(keys: readonly TourKey[]): Promise<TourKey[]>;

  /** DELETE /api/v1/tours/seen/me — "Show the tour again": forgets everything seen. */
  reset(): Promise<void>;
}
