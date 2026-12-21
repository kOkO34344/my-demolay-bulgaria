/** `{ items, total }` (or a bare array) to the items. */
export function unwrapItems<T>(result: { items: T[] } | T[] | null | undefined): T[] {
  if (!result) return [];
  return Array.isArray(result) ? result : result.items;
}

export interface PageRequest {
  /** 1-based page number. */
  page: number;
  pageSize: number;
  /** `(page - 1) * pageSize`, for RPCs that take an offset. */
  offset: number;
}

export interface PageResult<T> {
  items: T[];
  total: number;
}

export interface FetchAllOptions {
  pageSize: number;
  /** Never collect more than this many items (default 1000, PostgREST's `max_rows`). */
  maxItems?: number;
}

/**
 * Collects every page of a paged RPC. Stops when the items collected reach `total`, when a page is
 * shorter than `pageSize` (or empty), and never goes past `maxItems`: then it returns what it has.
 */
export async function fetchAllPages<T>(
  fetchPage: (request: PageRequest) => Promise<PageResult<T>>,
  { pageSize, maxItems = 1000 }: FetchAllOptions,
): Promise<T[]> {
  const items: T[] = [];
  for (let page = 1; items.length < maxItems; page += 1) {
    const result = await fetchPage({ page, pageSize, offset: (page - 1) * pageSize });
    items.push(...result.items);
    if (items.length >= result.total || result.items.length < pageSize) break;
  }
  return items.length > maxItems ? items.slice(0, maxItems) : items;
}
