import type { PersonRef } from '@/domain';

import { isUuid, localized } from './dto';
import { toSupabaseError } from './errors';
import type { SupabaseDeps } from './rpc';

const NAME_COLUMNS = 'user_id, display_name_en, display_name_bg, avatar_path';

/**
 * The names of people by id, in one query, for the ones the database shows this reader. It reads
 * only names and the avatar path: `get_member` would also return a member's private fields to staff
 * and write a "private data viewed" audit row for each person (decision 31).
 */
export async function readNames(
  deps: SupabaseDeps,
  ids: readonly string[],
): Promise<Map<string, PersonRef>> {
  const unique = [...new Set(ids.filter((id) => isUuid(id)))];
  const names = new Map<string, PersonRef>();
  if (unique.length === 0) return names;
  const { data, error } = await deps.client
    .from('members')
    .select(NAME_COLUMNS)
    .in('user_id', unique);
  if (error) throw toSupabaseError(error);
  for (const row of data ?? []) {
    names.set(row.user_id, {
      id: row.user_id,
      displayName: localized(row.display_name_en, row.display_name_bg),
      avatarUrl: row.avatar_path,
    });
  }
  return names;
}
