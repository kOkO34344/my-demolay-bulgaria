/** Shortest query that is searched (shorter ones show a prompt, never an empty result list). */
export const MIN_QUERY_LENGTH = 2;
/** Longest query kept; anything beyond is cut. */
export const MAX_QUERY_LENGTH = 100;
/** Results shown per group; the group links to the owning screen for the rest. */
export const RESULTS_PER_GROUP = 5;

/** Trims, collapses runs of whitespace to one space and cuts at {@link MAX_QUERY_LENGTH}. */
export function cleanQuery(raw: string | null | undefined): string {
  return (raw ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_QUERY_LENGTH).trim();
}

/** The searchable query, or `null` when it is shorter than {@link MIN_QUERY_LENGTH}. */
export function normalizeQuery(raw: string | null | undefined): string | null {
  const query = cleanQuery(raw);
  return [...query].length >= MIN_QUERY_LENGTH ? query : null;
}
