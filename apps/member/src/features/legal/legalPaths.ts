/**
 * Where the legal pages live, as plain strings.
 *
 * The legal components take a `LegalPaths` (prop, defaulting to `DEFAULT_LEGAL_PATHS`) instead of
 * importing route ids, so that they do not depend on `lib/routes.ts`. The defaults are the public
 * routes `/legal` and `/legal/:slug` fixed by the M2i spec. To follow the route table instead, pass
 * `{ index: paths.legalIndex(), document: (slug) => paths.legalDocument({ slug }) }` (or similar)
 * where the component is mounted.
 */
import type { LegalSlug } from './legalContent';

export interface LegalPaths {
  index: string;
  document: (slug: LegalSlug) => string;
}

export const DEFAULT_LEGAL_PATHS: LegalPaths = {
  index: '/legal',
  document: (slug) => `/legal/${slug}`,
};
