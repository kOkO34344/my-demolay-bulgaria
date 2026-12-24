import { ROUTE_PATTERNS } from '@/lib/routes';

/**
 * The paths that stay open while a person has not accepted the current documents: the accept page
 * itself, the legal pages (they also open signed out) and the helpdesk, to ask for help.
 */
export function isConsentExempt(pathname: string): boolean {
  return (
    pathname === ROUTE_PATTERNS.acceptTerms ||
    pathname === ROUTE_PATTERNS.helpdesk ||
    pathname === ROUTE_PATTERNS.legalIndex ||
    pathname.startsWith(`${ROUTE_PATTERNS.legalIndex}/`)
  );
}
