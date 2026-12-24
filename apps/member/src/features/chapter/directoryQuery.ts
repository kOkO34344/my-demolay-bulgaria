import type { DirectoryEntry } from '@/domain';

import { directoryFields } from '../search/contentMatch';
import { matchesText } from '../search/textMatch';

/** Case-insensitive match on the name and position in both languages and in Latin or Cyrillic letters. */
export function matchesDirectoryQuery(entry: DirectoryEntry, query: string): boolean {
  if (!query.trim()) return true;
  return matchesText(query, ...directoryFields(entry));
}
