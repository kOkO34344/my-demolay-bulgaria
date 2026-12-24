import { z } from 'zod';

/**
 * Tours contracts (M2g.10, written against `20260101960310_tours_rpcs.sql`): the set keys and the
 * zod schema the shape check parses `tours_seen_mine()` and `tours_mark_seen()` with. The keys repeat
 * `internal.tour_keys()` and `TOUR_KEYS` in the app.
 */
export const TOUR_KEY_VALUES = [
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

/** The caller's seen keys, in alphabetical order. */
export const tourKeysSchema = z.array(z.enum(TOUR_KEY_VALUES));
