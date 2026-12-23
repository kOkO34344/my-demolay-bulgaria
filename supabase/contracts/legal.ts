import { z } from 'zod';

/**
 * Legal contracts (M2i.4, written against `20260101980110_legal_status_rpcs.sql` and
 * `20260101980120_legal_parent_renew.sql`): the strict zod schemas the shape check parses the
 * accept-again RPCs with.
 *
 * - `consent_status()` returns what the caller has accepted against the current versions. `stale`
 *   lists only the required kinds (privacy, then terms). `photoChanged` asks again for the photo
 *   choice but never blocks. `needsParent` is true for a person under the parent-consent age with
 *   something stale; the database never returns a birth date.
 * - `consent_accept_current(p_kinds, p_photo, p_request_id)` and `parent_consent_renew(p_child_id,
 *   p_request_id, p_photo)` return the new status (the second one with the child id).
 */

/** The kinds a person can be asked to accept again (photo is a separate, optional choice). */
export const STALE_CONSENT_KINDS = ['privacy', 'terms'] as const;

const versionByKind = z.strictObject({
  privacy: z.string().nullable(),
  terms: z.string().nullable(),
  photo: z.string().nullable(),
});

export const CONSENT_STATUS_FIELDS = [
  'current',
  'accepted',
  'stale',
  'photoChanged',
  'needsParent',
] as const;

export const consentStatusSchema = z.strictObject({
  /** The current version of each kind (null if the database holds no current document). */
  current: versionByKind,
  /** The version of the latest granted row per kind (null if none). */
  accepted: versionByKind,
  stale: z.array(z.enum(STALE_CONSENT_KINDS)),
  photoChanged: z.boolean(),
  needsParent: z.boolean(),
});

export const parentRenewResultSchema = z.strictObject({
  childId: z.uuid(),
  status: consentStatusSchema,
});
