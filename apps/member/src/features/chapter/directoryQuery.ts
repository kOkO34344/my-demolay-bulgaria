import type { DirectoryEntry } from '@/domain';

/** Case-insensitive match on the name and position in both languages. */
export function matchesDirectoryQuery(entry: DirectoryEntry, query: string): boolean {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return true;
  const haystack = [
    entry.displayName.en,
    entry.displayName.bg,
    entry.position?.en,
    entry.position?.bg,
  ]
    .filter(Boolean)
    .join(' ')
    .toLocaleLowerCase();
  return haystack.includes(needle);
}
