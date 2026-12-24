/**
 * "DeMolay around the world" (M2g.6): the jurisdictions shown on /abroad. Static config, no member
 * data, nothing about people abroad.
 *
 * Source and check (2026-12-24):
 *  - demolay.bg, section "Дьо Моле по света": the countries, their order and the jurisdiction sites
 *    (Romania, Greece, Italy, Germany, France and Czechia publish one; Serbia, Albania and Portugal
 *    link to the directory).
 *  - https://beademolay.org/find-a-jurisdiction/: Region X lists Albania, Bulgaria, Czech Republic,
 *    France, Germany, Greece, Italy, Romania and Serbia in Europe, with Australia, Japan and South
 *    Africa; Portugal is in Region IX.
 *  - Czechia is shown in Region X (product owner, 2026-12-24), as the directory lists it, although
 *    demolay.bg still gives it a group of its own.
 */

export const JURISDICTIONS_CHECKED_ON = '2026-12-24';

/** DeMolay International's directory of jurisdictions ("All jurisdictions", "See the world map"). */
export const FIND_A_JURISDICTION_URL = 'https://beademolay.org/find-a-jurisdiction/';

export const JURISDICTION_GROUPS = ['bulgaria', 'regionX', 'regionIX', 'other'] as const;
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
  { code: 'RO', name: 'Romania', group: 'regionX', url: 'https://demolay.org.ro/' },
  { code: 'GR', name: 'Greece', group: 'regionX', url: 'https://demolay.gr/' },
  { code: 'RS', name: 'Serbia', group: 'regionX', url: FIND_A_JURISDICTION_URL },
  { code: 'AL', name: 'Albania', group: 'regionX', url: FIND_A_JURISDICTION_URL },
  { code: 'IT', name: 'Italy', group: 'regionX', url: 'https://www.demolay.it/' },
  { code: 'DE', name: 'Germany', group: 'regionX', url: 'https://www.demolay.de/' },
  { code: 'FR', name: 'France', group: 'regionX', url: 'https://www.demolay-france.org/' },
  { code: 'CZ', name: 'Czechia', group: 'regionX', url: 'https://demolay.cz/' },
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
