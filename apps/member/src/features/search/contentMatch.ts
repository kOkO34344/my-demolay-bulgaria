import type {
  AnnouncementView,
  DirectoryEntry,
  EventView,
  LocalizedText,
  ResourceView,
} from '@/domain';

import { matchesText } from './textMatch';

/**
 * The text of each kind of result that the global search compares on the client, in both languages.
 * Only fields the reader already sees on the owning screen's own list are used.
 */

const both = (text: LocalizedText | null | undefined) => [text?.en, text?.bg];

export function eventFields(event: EventView): Array<string | undefined> {
  return [
    event.translations.en?.title,
    event.translations.bg?.title,
    event.translations.en?.summary,
    event.translations.bg?.summary,
    ...both(event.location.name),
    ...both(event.chapterName),
  ];
}

export function postFields(post: AnnouncementView): Array<string | undefined> {
  return [
    post.translations.en?.title,
    post.translations.bg?.title,
    post.translations.en?.summary,
    post.translations.bg?.summary,
    ...both(post.chapterName),
  ];
}

export function resourceFields(resource: ResourceView): Array<string | undefined> {
  return [
    resource.translations.en?.title,
    resource.translations.bg?.title,
    resource.translations.en?.description,
    resource.translations.bg?.description,
    resource.fileName,
  ];
}

export function directoryFields(entry: DirectoryEntry): Array<string | undefined> {
  return [...both(entry.displayName), ...both(entry.position)];
}

/**
 * The reader's own list (as the owning screen loads it), narrowed to the items the query matches in
 * either script. Order is the list's own order.
 */
export function filterByQuery<T>(
  items: readonly T[],
  query: string,
  fieldsOf: (item: T) => Array<string | undefined>,
): T[] {
  return items.filter((item) => matchesText(query, ...fieldsOf(item)));
}

/**
 * Joins result sets that came from different searches (the typed text, its other-script spelling and
 * the client-side match) without repeats. Items are put in the order of `visible`, the reader's own
 * list, as far as they are in it; any others (for example from a list cut short) follow. Every item
 * comes from a repository call the owning screen also makes, so nothing new becomes visible.
 */
export function unionResults<T extends { id: string }>(
  visible: readonly T[] | undefined,
  ...found: ReadonlyArray<readonly T[] | undefined>
): T[] {
  const byId = new Map<string, T>();
  for (const list of found)
    for (const item of list ?? []) if (!byId.has(item.id)) byId.set(item.id, item);
  const ordered: T[] = [];
  for (const item of visible ?? []) {
    const hit = byId.get(item.id);
    if (hit) {
      ordered.push(hit);
      byId.delete(item.id);
    }
  }
  return [...ordered, ...byId.values()];
}
