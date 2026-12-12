import { matchPath } from 'react-router';

import { NOTIFICATION_CATEGORIES, type NotificationCategory } from '@/domain';
import { ROUTE_IDS, ROUTE_PATTERNS, type RouteId } from '@/lib/routes';

/** Pure helpers for the notifications screen (no React). */

export function parseCategory(value: string | null | undefined): NotificationCategory | 'all' {
  return (NOTIFICATION_CATEGORIES as readonly string[]).includes(value ?? '')
    ? (value as NotificationCategory)
    : 'all';
}

/** In-app path only: one leading slash, no scheme, no protocol-relative or backslash tricks. */
export function isSafeAppPath(path: string | null | undefined): path is string {
  if (!path || !path.startsWith('/') || path.startsWith('//')) return false;
  if (path.includes('\\')) return false;
  // eslint-disable-next-line no-control-regex
  return !/[\u0000-\u001f\u007f]/.test(path);
}

/** Static segments before `:param` ones, then longer before shorter: the most specific pattern wins. */
function specificity(pattern: string): [number, number] {
  const segments = pattern.split('/').filter(Boolean);
  const dynamic = segments.filter((s) => s.startsWith(':')).length;
  return [dynamic, -segments.length];
}

const ORDERED_ROUTE_IDS: RouteId[] = [...ROUTE_IDS].sort((a, b) => {
  const [da, la] = specificity(ROUTE_PATTERNS[a]);
  const [db, lb] = specificity(ROUTE_PATTERNS[b]);
  return da - db || la - lb;
});

/** Maps a safe app path to its route id (query and hash ignored); unknown paths give null. */
export function routeIdForPath(path: string): RouteId | null {
  if (!isSafeAppPath(path)) return null;
  const pathname = (path.split('#')[0] ?? '').split('?')[0] ?? '';
  for (const id of ORDERED_ROUTE_IDS) {
    if (matchPath({ path: ROUTE_PATTERNS[id], end: true }, pathname)) return id;
  }
  return null;
}
