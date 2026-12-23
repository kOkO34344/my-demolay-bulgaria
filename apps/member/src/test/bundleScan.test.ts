import { describe, expect, it } from 'vitest';

// The scanner is plain JavaScript (scripts/ runs under node without a build step).
// @ts-expect-error TS7016: no declaration file for a .mjs script
import * as scanner from '../../scripts/bundleScan.mjs';

interface Hit {
  needle: string;
  file?: string;
}
const { scanText, scanFiles, countNeedles, decodeJwtPayload, FORBIDDEN, DEMO_NEEDLES } =
  scanner as {
    scanText: (text: string, options?: unknown) => Hit[];
    scanFiles: (files: Array<{ file: string; text: string }>, options?: unknown) => Hit[];
    countNeedles: (text: string, needles?: string[]) => Record<string, number>;
    decodeJwtPayload: (token: string) => Record<string, unknown> | null;
    FORBIDDEN: string[];
    DEMO_NEEDLES: string[];
  };

const b64url = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
/** A JWT-shaped value; the signature is junk (nothing here verifies it). */
const jwt = (payload: object) =>
  `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url(payload)}.c2lnbmF0dXJl`;

describe('the bundle scanner', () => {
  it('finds a service-role JWT, however it is embedded', () => {
    const token = jwt({ iss: 'supabase-demo', role: 'service_role', exp: 1983812996 });
    const bundle = `const k="${token}";export{k}`;
    expect(scanText(bundle)).toEqual([{ needle: 'jwt role=service_role' }]);
  });

  it('accepts an anon JWT', () => {
    const token = jwt({ iss: 'supabase-demo', role: 'anon' });
    expect(scanText(`var a="${token}"`)).toEqual([]);
  });

  it('finds an sb_secret_ key value but not the bare prefix supabase-js contains', () => {
    expect(scanText('x.startsWith("sb_secret_")')).toEqual([]);
    expect(scanText('const k="sb_secret_ABCDEFGHijkl_01-23";')).toEqual([
      { needle: 'sb_secret_<key>' },
    ]);
  });

  it('finds the plain words service_role and SERVICE_ROLE', () => {
    expect(scanText('{"role":"service_role"}').map((hit) => hit.needle)).toContain('service_role');
    expect(scanText('SUPABASE_SERVICE_ROLE_KEY').map((hit) => hit.needle)).toContain(
      'SERVICE_ROLE',
    );
  });

  it.each([
    'GMAIL_APP_PASSWORD',
    'RESEND_API_KEY',
    'TWILIO_AUTH_TOKEN',
    'CRON_SECRET',
    'SCHEDULER_KEY',
    'SINK_VIEW_TOKEN',
    'HOOK_SECRET',
    'CODE_HMAC_PEPPER',
  ])('finds the secret name %s and nothing similar', (name) => {
    expect(scanText(`env.${name}`).map((hit) => hit.needle)).toContain(name);
    expect(scanText(`env.${name.toLowerCase()} ${name.slice(0, -1)}`)).toEqual([]);
  });

  it('finds demo and mock leftovers', () => {
    for (const needle of DEMO_NEEDLES) {
      expect(scanText(`before ${needle} after`).map((hit) => hit.needle)).toContain(needle);
    }
    expect(FORBIDDEN).toEqual(expect.arrayContaining(['service_role', 'SERVICE_ROLE']));
  });

  it('reports the file of each hit', () => {
    const hits = scanFiles([
      { file: 'assets/a.js', text: 'clean' },
      { file: 'assets/b.js', text: 'createMockRepositories' },
    ]);
    expect(hits).toEqual([{ file: 'assets/b.js', needle: 'createMockRepositories' }]);
  });

  it('can be limited to the demo needles for the mock sanity build', () => {
    const text = 'admin.demo and service_role';
    const hits = scanText(text, { needles: DEMO_NEEDLES, patterns: [] });
    expect(hits).toEqual([{ needle: 'admin.demo' }]);
  });

  it('decodes JWT payloads and rejects junk', () => {
    expect(decodeJwtPayload(jwt({ role: 'anon' }))).toEqual({ role: 'anon' });
    expect(decodeJwtPayload('eyJ.not-base64!.x')).toBeNull();
    expect(decodeJwtPayload('nothing')).toBeNull();
  });

  /**
   * Counts of the real supabase build (M4a.3, supabase-js 2.121.0, measured with a dummy URL and
   * key): the plain needles are absent, and the bare `sb_secret_` prefix occurs once (supabase-js's
   * own `startsWith('sb_secret_')`), which is why it is a pattern with a key-length tail and not a
   * needle. If supabase-js changes, `npm run check:bundle` shows it first.
   */
  it('records what a real supabase bundle contains', () => {
    const measured = { service_role: 0, SERVICE_ROLE: 0, sb_secret_: 1 };
    const supabaseJsLike = 'function a(k){return k.startsWith("sb_secret_")}';
    expect(countNeedles(supabaseJsLike, ['service_role', 'SERVICE_ROLE', 'sb_secret_'])).toEqual(
      measured,
    );
    expect(scanText(supabaseJsLike)).toEqual([]);
  });
});
