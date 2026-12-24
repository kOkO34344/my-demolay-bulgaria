import { CONSENT_DOCUMENT_VERSIONS, type ID } from '@/domain';

/**
 * The legal versions the demo seed records (M2i.4). Everybody has accepted the current launch
 * version except one fictional member, who signed an older one and is sent to `/accept-terms`
 * at the next sign-in: `yordan.hristov` (password in `NON_DEMO_CREDENTIALS`). The demo accounts
 * stay current so that the other screens are never gated.
 */
export const STALE_CONSENT_USER_ID: ID = 'u-s04';
export const STALE_CONSENT_VERSION = '2026-09';

/** The version a seeded account accepted at signup. */
export function seededConsentVersion(userId: ID): string {
  return userId === STALE_CONSENT_USER_ID
    ? STALE_CONSENT_VERSION
    : CONSENT_DOCUMENT_VERSIONS.privacy;
}
