/**
 * Role tips after the first sign-in (M2g.10). The keys are the card sets; they match
 * `internal.tour_keys()` in the database (migration 20260101960310). `active_dues` is reserved for
 * the dues cards of M2f and has no cards yet.
 */
export const TOUR_KEYS = [
  'member',
  'active_dues',
  'parent',
  'ch_mc',
  'ch_sec',
  'ch_treas',
  'ch_chairman',
  'national',
  'nat_treas',
  'sysadmin',
  'install',
] as const;
export type TourKey = (typeof TOUR_KEYS)[number];
