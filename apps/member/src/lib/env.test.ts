import { describe, expect, it } from 'vitest';

import { DEFAULT_LATENCY, parseEnv, parseLatency, validateBuildEnv } from './env';

describe('env parsing', () => {
  it('defaults to demo mode + mock data', () => {
    expect(parseEnv({ DEV: true })).toMatchObject({
      demoMode: true,
      dataSource: 'mock',
      apiBaseUrl: null,
    });
    expect(
      parseEnv({ VITE_DATA_SOURCE: 'api', VITE_API_BASE_URL: 'https://x.test/api/v1/' }),
    ).toMatchObject({
      dataSource: 'api',
      apiBaseUrl: 'https://x.test/api/v1',
    });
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
        VITE_DATA_SOURCE: 'api',
        VITE_API_BASE_URL: 'https://api.demolay.bg/v1',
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

  it('requires a valid API base URL for the api data source', () => {
    expect(validateBuildEnv({ VITE_DATA_SOURCE: 'api' })).toHaveLength(1);
    expect(validateBuildEnv({ VITE_DATA_SOURCE: 'api', VITE_API_BASE_URL: 'nope' })).toHaveLength(
      1,
    );
  });
});
