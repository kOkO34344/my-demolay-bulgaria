import type { ConsentRecord, ConsentKind } from '../types/members';
import { STALE_CONSENT_KINDS, type ConsentStatus, type ConsentVersions } from '../types/legal';

/**
 * The accept-again rules of M2i.2, repeated for the demo backend (the SQL is the source of truth:
 * `internal.consent_status_for`). Pure: the caller passes the person's rows and the current versions.
 */

/** Newest first; rows with the same time keep their stored order, the later one is newer. */
function newestFirst(rows: readonly ConsentRecord[]): ConsentRecord[] {
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) =>
      a.row.acceptedAt === b.row.acceptedAt
        ? b.index - a.index
        : a.row.acceptedAt < b.row.acceptedAt
          ? 1
          : -1,
    )
    .map(({ row }) => row);
}

const isGranted = (row: ConsentRecord): boolean => row.granted !== false;

/** The version of the latest granted row of a kind, or null. */
export function acceptedVersion(rows: readonly ConsentRecord[], kind: ConsentKind): string | null {
  return newestFirst(rows).find((row) => row.kind === kind && isGranted(row))?.version ?? null;
}

/** True when the latest photo row is a grant (a declined box is a row with `granted: false`). */
export function hasPhotoConsent(rows: readonly ConsentRecord[]): boolean {
  const latest = newestFirst(rows).find((row) => row.kind === 'photo');
  return latest !== undefined && isGranted(latest);
}

/**
 * What a person has accepted against `current`. `stale` holds the required kinds whose accepted
 * version differs (privacy first, then terms); `photoChanged` is true only when the latest photo
 * row is a grant of an older version (a declined photo is never asked again);
 * `needsParent` is `under14` with something stale.
 */
export function consentStatusOf(
  rows: readonly ConsentRecord[],
  current: ConsentVersions,
  under14: boolean,
): ConsentStatus {
  const accepted: ConsentVersions = {
    privacy: acceptedVersion(rows, 'privacy'),
    terms: acceptedVersion(rows, 'terms'),
    photo: acceptedVersion(rows, 'photo'),
  };
  const stale = STALE_CONSENT_KINDS.filter((kind) => accepted[kind] !== current[kind]);
  const latestPhoto = newestFirst(rows).find((row) => row.kind === 'photo');
  const photoChanged =
    latestPhoto !== undefined && isGranted(latestPhoto) && latestPhoto.version !== current.photo;
  return { current, accepted, stale, photoChanged, needsParent: under14 && stale.length > 0 };
}
