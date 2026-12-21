/**
 * Security headers of `vite preview` for the stack e2e suite (M4a decision 14). The preview serves
 * the production headers of vercel.json; when the e2e build runs against a local Supabase stack,
 * the stack's origin (`E2E_SUPABASE_ORIGIN`, for example http://127.0.0.1:63321) is added to
 * `connect-src` and `img-src`. Production never gets it: vercel.json is not changed, and the origin
 * must be a loopback http(s) origin. `upgrade-insecure-requests` stays: Chromium does not upgrade
 * requests to 127.0.0.1 or localhost (verified in M4a.0, V9).
 * Dependency-free on purpose: vite.config.ts imports it in Node.
 */
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost']);
const DIRECTIVES = ['connect-src', 'img-src'];

/** The origin itself, or an error when it is not a bare loopback origin. */
export function loopbackOrigin(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`E2E_SUPABASE_ORIGIN is not a URL: "${value}"`);
  }
  if (!['http:', 'https:'].includes(url.protocol) || !LOOPBACK_HOSTS.has(url.hostname)) {
    throw new Error(`E2E_SUPABASE_ORIGIN must be a local stack origin (got "${value}")`);
  }
  if (url.origin !== value.replace(/\/+$/, '')) {
    throw new Error(`E2E_SUPABASE_ORIGIN must be an origin without a path (got "${value}")`);
  }
  return url.origin;
}

/** Adds the origin to the listed directives of a CSP. */
export function addOriginToCsp(csp: string, origin: string): string {
  return csp
    .split(';')
    .map((part) => {
      const directive = part.trim();
      const name = directive.split(/\s+/)[0] ?? '';
      if (!DIRECTIVES.includes(name)) return directive;
      return directive.split(/\s+/).includes(origin) ? directive : `${directive} ${origin}`;
    })
    .filter((directive) => directive !== '')
    .join('; ');
}

/** The preview headers with the e2e origin added, or unchanged when there is none. */
export function withPreviewOrigin(
  headers: Record<string, string>,
  origin: string | undefined,
): Record<string, string> {
  const value = origin?.trim();
  if (!value) return headers;
  const csp = headers['Content-Security-Policy'];
  if (!csp) throw new Error('The preview headers have no Content-Security-Policy');
  return { ...headers, 'Content-Security-Policy': addOriginToCsp(csp, loopbackOrigin(value)) };
}
