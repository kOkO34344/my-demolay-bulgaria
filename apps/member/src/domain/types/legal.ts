import type { ID } from './common';

/**
 * Accepting the legal documents again (M2i.4). The kinds are the three consent kinds: privacy and
 * terms are required (they can be `stale` and block the app); photo is an optional choice that
 * asks again when its version changes but never blocks.
 */

/** The consent kinds a person can be made to accept again. */
export const STALE_CONSENT_KINDS = ['privacy', 'terms'] as const;
export type StaleConsentKind = (typeof STALE_CONSENT_KINDS)[number];

/**
 * The launch version of the legal documents. The repository's own files are the source of truth
 * (`features/legal`); this constant is what the demo backend reports as current, so that the data
 * layer never depends on the content loader. A test keeps the two equal.
 */
export const LAUNCH_LEGAL_VERSION = '2027-01';

/** The version of each consent kind; `null` where nothing is recorded or current. */
export interface ConsentVersions {
  privacy: string | null;
  terms: string | null;
  photo: string | null;
}

/** What one person has accepted against the current versions (the shape of `consent_status()`). */
export interface ConsentStatus {
  current: ConsentVersions;
  accepted: ConsentVersions;
  /** Required kinds whose accepted version differs from the current one, privacy first. */
  stale: StaleConsentKind[];
  /** The latest photo row is a grant of an older version: ask again, never block. */
  photoChanged: boolean;
  /** Under the parent-consent age with something stale: a parent has to accept. */
  needsParent: boolean;
}

export interface AcceptCurrentInput {
  /** Every stale required kind; privacy and terms only. */
  kinds: StaleConsentKind[];
  /** The photo choice (accept or decline) when it is made now; omit to leave it. */
  photo?: boolean;
}

export interface ParentRenewInput {
  childId: ID;
  photo?: boolean;
}

/** The linked child's status after a parent renewed. */
export interface ParentRenewResult {
  childId: ID;
  status: ConsentStatus;
}
