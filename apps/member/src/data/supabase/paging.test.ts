import { describe, expect, it, vi } from 'vitest';

import { fetchAllPages, unwrapItems } from './paging';

describe('unwrapItems', () => {
  it('unwraps { items, total }, passes arrays and tolerates null', () => {
    expect(unwrapItems({ items: [1, 2] })).toEqual([1, 2]);
    expect(unwrapItems([3])).toEqual([3]);
    expect(unwrapItems(null)).toEqual([]);
  });
});

describe('fetchAllPages', () => {
  const pager = (total: number) =>
    vi.fn(({ page, pageSize }: { page: number; pageSize: number }) =>
      Promise.resolve({
        items: Array.from(
          { length: Math.max(0, Math.min(pageSize, total - (page - 1) * pageSize)) },
          (_, i) => (page - 1) * pageSize + i,
        ),
        total,
      }),
    );

  it('collects every page until total', async () => {
    const fetchPage = pager(7);
    expect(await fetchAllPages(fetchPage, { pageSize: 3 })).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(fetchPage).toHaveBeenCalledTimes(3);
    expect(fetchPage).toHaveBeenLastCalledWith({ page: 3, pageSize: 3, offset: 6 });
  });

  it('stops at a short page even when total is larger than what exists', async () => {
    const fetchPage = vi.fn(({ page }: { page: number }) =>
      Promise.resolve({ items: page === 1 ? [1, 2] : [3], total: 100 }),
    );
    expect(await fetchAllPages(fetchPage, { pageSize: 2 })).toEqual([1, 2, 3]);
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });

  it('fetches once when everything fits one full page', async () => {
    const fetchPage = pager(3);
    expect(await fetchAllPages(fetchPage, { pageSize: 3 })).toEqual([0, 1, 2]);
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });

  it('never loops past maxItems and returns what it has', async () => {
    const fetchPage = pager(100_000);
    const items = await fetchAllPages(fetchPage, { pageSize: 400, maxItems: 1000 });
    expect(items).toHaveLength(1000);
    expect(fetchPage).toHaveBeenCalledTimes(3);
  });

  it('defaults maxItems to 1000', async () => {
    const items = await fetchAllPages(pager(5000), { pageSize: 500 });
    expect(items).toHaveLength(1000);
  });

  it('returns an empty list for an empty first page', async () => {
    expect(await fetchAllPages(pager(0), { pageSize: 10 })).toEqual([]);
  });
});
