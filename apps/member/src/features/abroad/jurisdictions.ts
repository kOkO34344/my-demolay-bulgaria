/**
 * "DeMolay around the world" (M2g.6): the jurisdictions shown on /abroad. Static config, no member
 * data, nothing about people abroad.
 *
 * Source and check (2026-12-24):
 *  - demolay.bg, section "Дьо Моле по света", is the intended source, but the site answered HTTP 500
 *    on 2026-12-24, so the countries and groups come from docs/milestones/M2g.md (M2g.6).
 *  - Checked the same day against https://beademolay.org/find-a-jurisdiction/: Region X lists
 *    Albania, Bulgaria, Czech Republic, France, Germany, Greece, Italy, Romania and Serbia in Europe,
 *    with Australia, Japan and South Africa; Portugal is in Region IX. The page gives no website for
 *    a European jurisdiction, so every country but Bulgaria links to the directory.
 *  - Czechia keeps the spec's own group ("confirmed, outside the directory") although the directory
 *    now lists it in Region X: an open question for the product owner.
 * Re-check against demolay.bg when it is back and update `JURISDICTIONS_CHECKED_ON`.
 */

export const JURISDICTIONS_CHECKED_ON = '2026-12-24';

/** DeMolay International's directory of jurisdictions ("All jurisdictions", "See the world map"). */
export const FIND_A_JURISDICTION_URL = 'https://beademolay.org/find-a-jurisdiction/';

export const JURISDICTION_GROUPS = ['bulgaria', 'regionX', 'czechia', 'regionIX', 'other'] as const;
export type JurisdictionGroup = (typeof JURISDICTION_GROUPS)[number];

export type CountryCode = 'BG' | 'RO' | 'GR' | 'RS' | 'AL' | 'IT' | 'DE' | 'FR' | 'CZ' | 'PT';

export interface Jurisdiction {
  code: CountryCode;
  /** English name, shown in both languages as on the public site. */
  name: string;
  group: JurisdictionGroup;
  /** The jurisdiction's site, or the directory when none is published. */
  url: string;
}

/** In the order of the public site's list. */
export const JURISDICTIONS: readonly Jurisdiction[] = [
  { code: 'BG', name: 'Bulgaria', group: 'bulgaria', url: 'https://demolay.bg/' },
  { code: 'RO', name: 'Romania', group: 'regionX', url: FIND_A_JURISDICTION_URL },
  { code: 'GR', name: 'Greece', group: 'regionX', url: FIND_A_JURISDICTION_URL },
  { code: 'RS', name: 'Serbia', group: 'regionX', url: FIND_A_JURISDICTION_URL },
  { code: 'AL', name: 'Albania', group: 'regionX', url: FIND_A_JURISDICTION_URL },
  { code: 'IT', name: 'Italy', group: 'regionX', url: FIND_A_JURISDICTION_URL },
  { code: 'DE', name: 'Germany', group: 'regionX', url: FIND_A_JURISDICTION_URL },
  { code: 'FR', name: 'France', group: 'regionX', url: FIND_A_JURISDICTION_URL },
  { code: 'CZ', name: 'Czechia', group: 'czechia', url: FIND_A_JURISDICTION_URL },
  { code: 'PT', name: 'Portugal', group: 'regionIX', url: FIND_A_JURISDICTION_URL },
];

/** Groups that at least one listed country belongs to, in legend order. */
export function groupsInUse(list: readonly Jurisdiction[] = JURISDICTIONS): JurisdictionGroup[] {
  return JURISDICTION_GROUPS.filter((group) => list.some((j) => j.group === group));
}

/** The id of a group's SVG pattern (one set per page, shared by the map and the legend). */
export function groupPatternId(prefix: string, group: JurisdictionGroup): string {
  return `${prefix}-${group}`;
}
