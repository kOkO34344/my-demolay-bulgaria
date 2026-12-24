import { safeRedirectTarget } from '@/app/routes';
import { paths, ROUTE_PATTERNS } from '@/lib/routes';

/**
 * Where `?next=` leads after accepting: an in-app path only (one leading slash, no host, no scheme,
 * no backslash), never back to this page or to login; otherwise home.
 */
export function acceptNextTarget(raw: string | null): string {
  const target = safeRedirectTarget(raw);
  if (!target || target.split(/[?#]/, 1)[0] === ROUTE_PATTERNS.acceptTerms) return paths.home();
  return target;
}
