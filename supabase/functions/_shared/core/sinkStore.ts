/** A sink kept in memory, for tests. */
import type { SinkEntry, SinkItem, SinkQuery, SinkStore } from './providers/types.ts';

export class MemorySinkStore implements SinkStore {
  readonly items: SinkItem[] = [];

  put(entry: SinkEntry): Promise<{ id: number }> {
    const id = this.items.length + 1;
    this.items.push({ ...entry, id, createdAt: new Date().toISOString() });
    return Promise.resolve({ id });
  }

  list(query: SinkQuery): Promise<SinkItem[]> {
    const since = query.since ? Date.parse(query.since) : Number.NEGATIVE_INFINITY;
    return Promise.resolve(
      this.items
        .filter((item) => !query.to || item.to === query.to)
        .filter((item) => Date.parse(item.createdAt) >= since)
        .sort((a, b) => b.id - a.id)
        .slice(0, query.limit),
    );
  }
}
