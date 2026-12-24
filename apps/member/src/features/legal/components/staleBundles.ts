import type { ConsentBundleKind } from '../legalContent';

/** The two kinds a version change can block on, in the order the database lists them. */
export const STALE_BUNDLES: readonly ConsentBundleKind[] = ['privacy', 'terms'];
