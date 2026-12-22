/** CORS for the browser app: only the origins of `APP_ORIGINS` are ever echoed. */
export const ALLOW_HEADERS = 'authorization, apikey, content-type, x-client-info, x-request-id';
export const EXPOSE_HEADERS = 'x-request-id, retry-after';
export const ALLOW_METHODS = 'GET, POST, OPTIONS';

export function isAllowedOrigin(origin: string | null, allowed: readonly string[]): boolean {
  return origin !== null && allowed.includes(origin);
}

export function corsHeaders(
  origin: string | null,
  allowed: readonly string[],
): Record<string, string> {
  return {
    Vary: 'Origin',
    ...(isAllowedOrigin(origin, allowed) && {
      'Access-Control-Allow-Origin': origin as string,
      'Access-Control-Allow-Headers': ALLOW_HEADERS,
      'Access-Control-Allow-Methods': ALLOW_METHODS,
      'Access-Control-Max-Age': '600',
      'Access-Control-Expose-Headers': EXPOSE_HEADERS,
    }),
  };
}

export function preflightResponse(origin: string | null, allowed: readonly string[]): Response {
  return new Response(null, { status: 204, headers: corsHeaders(origin, allowed) });
}
