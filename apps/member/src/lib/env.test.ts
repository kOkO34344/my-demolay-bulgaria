import { describe, expect, it } from 'vitest';

import { DEFAULT_LATENCY, parseEnv, parseFlag, parseLatency, validateBuildEnv } from './env';
import { looksLikeServiceKey } from './envValidation';

/** A JWT-shaped value with the given payload (no signature check happens anywhere here). */
const jwtWith = (payload: object) =>
  `eyJhbGciOiJIUzI1NiJ9.${btoa(JSON.stringify(payload)).replace(/=+$/, '')}.signature`;

describe('env parsing', () => {
  it('defaults to demo mode + mock data', () => {
    expect(parseEnv({ DEV: true })).toMatchObject({
      demoMode: true,
      dataSource: 'mock',
    });
    expect(parseEnv({ VITE_DATA_SOURCE: 'supabase' })).toMatchObject({ dataSource: 'supabase' });
    // The FastAPI placeholder source was removed: an old value falls back to the mock at runtime
    // (a build fails validation instead, see below).
    expect(parseEnv({ VITE_DATA_SOURCE: 'api' })).toMatchObject({ dataSource: 'mock' });
  });

  it('defaults demo mode to on in dev/tests and off in production builds', () => {
    expect(parseEnv({ DEV: false }).demoMode).toBe(false);
    expect(parseEnv({}).demoMode).toBe(false);
    expect(parseEnv({ DEV: true }).demoMode).toBe(true);
  });

  it('lets an explicit VITE_DEMO_MODE win over the default', () => {
    expect(parseEnv({ DEV: false, VITE_DEMO_MODE: 'true' }).demoMode).toBe(true);
    expect(parseEnv({ DEV: true, VITE_DEMO_MODE: ' FALSE ' }).demoMode).toBe(false);
  });

  it('reads the supabase source, URL, key and flags', () => {
    const parsed = parseEnv({
      DEV: true,
      VITE_DATA_SOURCE: ' Supabase ',
      VITE_SUPABASE_URL: 'http://127.0.0.1:54321/',
      VITE_SUPABASE_ANON_KEY: ' sb_publishable_x ',
      VITE_FUNCTIONS_ENABLED: 'TRUE',
    });
    expect(parsed).toMatchObject({
      dataSource: 'supabase',
      supabaseUrl: 'http://127.0.0.1:54321',
      supabaseAnonKey: 'sb_publishable_x',
      functionsEnabled: true,
      contractCheck: true,
    });
    expect(parseEnv({}).supabaseUrl).toBeNull();
    expect(parseEnv({}).supabaseAnonKey).toBeNull();
    expect(parseEnv({}).functionsEnabled).toBe(false);
  });

  it('never enables demo mode with the supabase source', () => {
    expect(parseEnv({ DEV: true, VITE_DATA_SOURCE: 'supabase' }).demoMode).toBe(false);
    expect(parseEnv({ VITE_DATA_SOURCE: 'supabase', VITE_DEMO_MODE: 'true' }).demoMode).toBe(false);
  });

  it('checks contracts in dev and tests by default, not in production builds', () => {
    expect(parseEnv({ DEV: true }).contractCheck).toBe(true);
    expect(parseEnv({ MODE: 'test' }).contractCheck).toBe(true);
    expect(parseEnv({ DEV: false, MODE: 'production' }).contractCheck).toBe(false);
    expect(parseEnv({ DEV: false, VITE_CONTRACT_CHECK: 'true' }).contractCheck).toBe(true);
    expect(parseEnv({ DEV: true, VITE_CONTRACT_CHECK: 'false' }).contractCheck).toBe(false);
  });

  it('keeps SMS verification off unless VITE_PHONE_VERIFICATION is true (email code only)', () => {
    expect(parseEnv({}).phoneVerification).toBe(false);
    expect(parseEnv({ DEV: true, MODE: 'test' }).phoneVerification).toBe(false);
    expect(parseEnv({ VITE_PHONE_VERIFICATION: 'true' }).phoneVerification).toBe(true);
    expect(parseEnv({ VITE_PHONE_VERIFICATION: ' FALSE ' }).phoneVerification).toBe(false);
    expect(validateBuildEnv({ VITE_PHONE_VERIFICATION: 'true' })).toEqual([]);
    expect(validateBuildEnv({ VITE_PHONE_VERIFICATION: 'yes' })).toHaveLength(1);
  });

  it('parses flags strictly, with a fallback', () => {
    expect(parseFlag(' True ', false)).toBe(true);
    expect(parseFlag('false', true)).toBe(false);
    expect(parseFlag('yes', true)).toBe(true);
    expect(parseFlag(undefined, false)).toBe(false);
  });

  it('parses latency as a number or range', () => {
    expect(parseLatency({})).toEqual(DEFAULT_LATENCY);
    expect(parseLatency({ MODE: 'test' })).toEqual({ min: 0, max: 0 });
    expect(parseLatency({ VITE_MOCK_LATENCY_MS: '300' })).toEqual({ min: 300, max: 300 });
    expect(parseLatency({ VITE_MOCK_LATENCY_MS: '450-250' })).toEqual({ min: 250, max: 450 });
    expect(parseLatency({ VITE_MOCK_LATENCY_MS: 'fast' })).toEqual(DEFAULT_LATENCY);
  });
});

describe('build env validation', () => {
  it('accepts an empty env and valid values', () => {
    expect(validateBuildEnv({})).toEqual([]);
    expect(
      validateBuildEnv({
        VITE_DATA_SOURCE: 'mock',
        VITE_DEMO_MODE: 'false',
        VITE_MOCK_LATENCY_MS: '250-450',
      }),
    ).toEqual([]);
  });

  it('reports every malformed value', () => {
    const problems = validateBuildEnv({
      VITE_DATA_SOURCE: 'sql',
      VITE_DEMO_MODE: 'yes',
      VITE_MOCK_LATENCY_MS: 'fast',
    });
    expect(problems).toHaveLength(3);
  });

  it('rejects the removed api data source with a message that names supabase', () => {
    const problems = validateBuildEnv({
      VITE_DATA_SOURCE: 'api',
      VITE_API_BASE_URL: 'https://api.demolay.bg/v1',
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('supabase');
  });

  const supabase = {
    VITE_DATA_SOURCE: 'supabase',
    VITE_SUPABASE_URL: 'https://abc.supabase.co',
    VITE_SUPABASE_ANON_KEY: 'sb_publishable_example',
  };

  it('accepts a supabase build with an https URL or a local http URL', () => {
    expect(validateBuildEnv(supabase)).toEqual([]);
    expect(validateBuildEnv({ ...supabase, VITE_SUPABASE_URL: 'http://127.0.0.1:63321' })).toEqual(
      [],
    );
    expect(validateBuildEnv({ ...supabase, VITE_SUPABASE_URL: 'http://localhost:54321' })).toEqual(
      [],
    );
    expect(
      validateBuildEnv({
        ...supabase,
        VITE_CONTRACT_CHECK: 'true',
        VITE_FUNCTIONS_ENABLED: 'false',
      }),
    ).toEqual([]);
  });

  it('requires an https URL (except loopback) and a key for the supabase source', () => {
    expect(validateBuildEnv({ VITE_DATA_SOURCE: 'supabase' })).toHaveLength(2);
    expect(
      validateBuildEnv({ ...supabase, VITE_SUPABASE_URL: 'http://abc.supabase.co' }),
    ).toHaveLength(1);
    expect(validateBuildEnv({ ...supabase, VITE_SUPABASE_URL: 'not a url' })).toHaveLength(1);
    expect(validateBuildEnv({ ...supabase, VITE_SUPABASE_ANON_KEY: ' ' })).toHaveLength(1);
  });

  it('rejects demo mode with the supabase source', () => {
    expect(validateBuildEnv({ ...supabase, VITE_DEMO_MODE: 'true' })).toEqual([
      'VITE_DEMO_MODE=true is not allowed with VITE_DATA_SOURCE=supabase',
    ]);
    expect(validateBuildEnv({ ...supabase, VITE_DEMO_MODE: 'false' })).toEqual([]);
  });

  it('rejects any VITE_* name that mentions SERVICE or SECRET, in every data source', () => {
    const problems = validateBuildEnv({
      VITE_SUPABASE_SERVICE_ROLE_KEY: 'x',
      VITE_STRIPE_SECRET: '',
      VITE_secret_thing: 'x',
      OTHER_SECRET: 'not a VITE_ name',
    });
    expect(problems).toHaveLength(3);
    expect(problems.join('\n')).toContain('VITE_SUPABASE_SERVICE_ROLE_KEY');
  });

  it('rejects a secret or service-role key in the anon key variable', () => {
    expect(
      validateBuildEnv({ ...supabase, VITE_SUPABASE_ANON_KEY: 'sb_secret_example' }),
    ).toHaveLength(1);
    expect(
      validateBuildEnv({ ...supabase, VITE_SUPABASE_ANON_KEY: jwtWith({ role: 'service_role' }) }),
    ).toHaveLength(1);
    expect(
      validateBuildEnv({ ...supabase, VITE_SUPABASE_ANON_KEY: jwtWith({ role: 'anon' }) }),
    ).toEqual([]);
  });

  it('rejects a secret key under any VITE_* name, in every data source', () => {
    const service = jwtWith({ role: 'service_role' });
    expect(validateBuildEnv({ ...supabase, VITE_ANALYTICS_ID: 'sb_secret_abc' })).toEqual([
      'VITE_ANALYTICS_ID holds a secret or service-role key; use the publishable key',
    ]);
    const mock = validateBuildEnv({ VITE_MAPS_TOKEN: service });
    expect(mock).toHaveLength(1);
    expect(mock[0]).toContain('VITE_MAPS_TOKEN');
    // The message goes to build logs, so it names the variable and never shows the value.
    expect(mock[0]).not.toContain(service);
    // Vite inlines VITE_* values only.
    expect(validateBuildEnv({ OTHER_KEY: service })).toEqual([]);
  });

  it('recognises service keys without trusting malformed tokens', () => {
    expect(looksLikeServiceKey('sb_secret_abc')).toBe(true);
    expect(looksLikeServiceKey(jwtWith({ role: 'service_role', iss: 'supabase-demo' }))).toBe(true);
    expect(looksLikeServiceKey(jwtWith({ role: 'anon' }))).toBe(false);
    expect(looksLikeServiceKey('sb_publishable_abc')).toBe(false);
    expect(looksLikeServiceKey('eyJ.not-base64!.x')).toBe(false);
  });

  it('validates the two new flags', () => {
    expect(
      validateBuildEnv({ VITE_CONTRACT_CHECK: 'on', VITE_FUNCTIONS_ENABLED: '1' }),
    ).toHaveLength(2);
  });
});
