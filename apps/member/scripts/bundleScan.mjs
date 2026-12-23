/**
 * What `check-bundle.mjs` looks for in a built bundle, kept apart so a unit test can exercise it
 * (src/test/bundleScan.test.ts). Pure functions over text; no file or process access.
 *
 * Two groups:
 *  - demo and mock leftovers (the mock backend and its seed must not ship in a supabase build);
 *  - secrets: a service-role JWT or a `sb_secret_` key must never reach the browser (M4a decision
 *    and the "no service-role key in the browser" rule).
 *
 * M4a.0 V18 measured supabase-js 2.121.0: `service_role` and `SERVICE_ROLE` occur 0 times in a
 * bundle that uses auth, RPC, signed URLs and functions, so both stay as plain needles. The bare
 * prefix `sb_secret_` occurs once (supabase-js's own `startsWith('sb_secret_')` check), so it is NOT
 * a needle: the pattern below needs a key-length tail after the prefix.
 */

/** Plain-text needles of the demo backend. */
export const DEMO_NEEDLES = [
  'Demo!',
  '.demo"',
  'admin.demo',
  'simeon.atanasov',
  'createMockRepositories',
  'buildSeedState',
];

/**
 * Plain words that only a service-role key (or code that handles one) contains, and the names of the
 * secrets of the edge functions (M4b), which the browser never needs.
 */
export const SECRET_NEEDLES = [
  'service_role',
  'SERVICE_ROLE',
  'GMAIL_APP_PASSWORD',
  'RESEND_API_KEY',
  'TWILIO_AUTH_TOKEN',
  'CRON_SECRET',
  'SCHEDULER_KEY',
  'SINK_VIEW_TOKEN',
  'HOOK_SECRET',
  'CODE_HMAC_PEPPER',
];

/** Regular expressions for secrets: a `sb_secret_` key value, not the bare prefix. */
export const SECRET_PATTERNS = [{ name: 'sb_secret_<key>', regex: /sb_secret_[A-Za-z0-9_-]{8,}/ }];

/** Everything a non-mock build must not contain as plain text. */
export const FORBIDDEN = [...DEMO_NEEDLES, ...SECRET_NEEDLES];

const JWT = /eyJ[A-Za-z0-9_-]{4,}\.eyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]*/g;

/** The payload of a JWT-shaped token, or null when it does not decode to a JSON object. */
export function decodeJwtPayload(token) {
  const part = token.split('.')[1];
  if (!part) return null;
  try {
    const base64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const text = Buffer.from(base64, 'base64').toString('utf8');
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Every finding in one text: a needle (`{ needle }`), a secret pattern (`{ needle: <pattern name> }`)
 * or a JWT whose payload says `role: service_role` (`{ needle: 'jwt role=service_role' }`).
 * `needles` defaults to the plain needles of a non-mock build.
 */
export function scanText(text, { needles = FORBIDDEN, patterns = SECRET_PATTERNS } = {}) {
  const found = [];
  for (const needle of needles) {
    if (text.includes(needle)) found.push({ needle });
  }
  for (const { name, regex } of patterns) {
    if (regex.test(text)) found.push({ needle: name });
  }
  for (const token of text.match(JWT) ?? []) {
    const payload = decodeJwtPayload(token);
    if (payload && payload.role === 'service_role') found.push({ needle: 'jwt role=service_role' });
  }
  return found;
}

/** Counts of each plain needle in a text (used to record what a real build contains). */
export function countNeedles(text, needles = FORBIDDEN) {
  return Object.fromEntries(needles.map((needle) => [needle, text.split(needle).length - 1]));
}

/** Scans `{ file, text }` records; returns `{ file, needle }` for every finding. */
export function scanFiles(files, options) {
  return files.flatMap(({ file, text }) =>
    scanText(text, options).map((hit) => ({ file, ...hit })),
  );
}
