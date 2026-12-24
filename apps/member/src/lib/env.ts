/**
 * Typed access to VITE_* environment variables (see .env.example).
 * Pure parsers take an env object so they can be unit-tested; `env` is the parsed runtime config.
 */

export interface RawEnv {
  VITE_DEMO_MODE?: string;
  VITE_DATA_SOURCE?: string;
  VITE_MOCK_LATENCY_MS?: string;
  VITE_SUPABASE_URL?: string;
  /** The project's publishable (anon) key. Never a service-role or secret key. */
  VITE_SUPABASE_ANON_KEY?: string;
  VITE_CONTRACT_CHECK?: string;
  VITE_FUNCTIONS_ENABLED?: string;
  VITE_PHONE_VERIFICATION?: string;
  /** The Cloudflare Turnstile SITE key (public by design; the secret lives only in the signup function). */
  VITE_TURNSTILE_SITE_KEY?: string;
  MODE?: string;
  /** True in the dev server and in tests; false in production builds. */
  DEV?: boolean;
}

/** `mock` is the demo backend; `supabase` talks to a Supabase project (M4a). */
export type DataSource = 'mock' | 'supabase';

export interface LatencyRange {
  min: number;
  max: number;
}

export interface AppEnv {
  /**
   * Demo mode. Defaults to the dev server/tests (on) and production builds (off); an explicit
   * true/false wins. Always off with the `supabase` data source (demo mode needs the mock).
   */
  demoMode: boolean;
  dataSource: DataSource;
  /** Supabase API URL without a trailing slash (`supabase` source only). */
  supabaseUrl: string | null;
  supabaseAnonKey: string | null;
  /**
   * Parse every RPC result against its contract in supabase/contracts (M4a decision 12). Default:
   * on in the dev server and tests, off in production builds; an explicit true/false wins.
   */
  contractCheck: boolean;
  /** Call the edge functions (M4b). Default off: flows that need one show "not connected yet". */
  functionsEnabled: boolean;
  /**
   * Confirm a phone number with an SMS code (`VITE_PHONE_VERIFICATION`). Default OFF: email code only
   * (DECISIONS 2026-12-23). This is the UI's copy of the switch; the database's is the row
   * `phone_verification` in `internal.settings`, and the two are turned on together
   * (docs/PRODUCTION-RUNBOOK.md).
   */
  phoneVerification: boolean;
  /** Turnstile site key of the human check on sign-up; null = no widget (local, staging without keys). */
  turnstileSiteKey: string | null;
  mockLatency: LatencyRange;
  isTest: boolean;
}

export const DEFAULT_LATENCY: LatencyRange = { min: 250, max: 450 };

export function parseDemoMode(raw: RawEnv): boolean {
  const value = raw.VITE_DEMO_MODE?.trim().toLowerCase();
  if (value === 'true') return true;
  if (value === 'false') return false;
  return raw.DEV === true;
}

export function parseDataSource(raw: RawEnv): DataSource {
  const value = raw.VITE_DATA_SOURCE?.trim().toLowerCase();
  return value === 'supabase' ? value : 'mock';
}

/** "true"/"false" (any case, trimmed) win; anything else gives the fallback. */
export function parseFlag(value: string | undefined, fallback: boolean): boolean {
  const flag = value?.trim().toLowerCase();
  if (flag === 'true') return true;
  if (flag === 'false') return false;
  return fallback;
}

/** "300" → {300,300}; "250-450" → {250,450}; invalid/empty → default (0 in test mode). */
export function parseLatency(raw: RawEnv): LatencyRange {
  const value = raw.VITE_MOCK_LATENCY_MS?.trim();
  if (!value) return raw.MODE === 'test' ? { min: 0, max: 0 } : DEFAULT_LATENCY;
  const match = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(value);
  if (!match) return DEFAULT_LATENCY;
  const min = Number(match[1]);
  const max = match[2] !== undefined ? Number(match[2]) : min;
  return { min: Math.min(min, max), max: Math.max(min, max) };
}

export function parseEnv(raw: RawEnv): AppEnv {
  const supabaseUrl = raw.VITE_SUPABASE_URL?.trim();
  const anonKey = raw.VITE_SUPABASE_ANON_KEY?.trim();
  const dataSource = parseDataSource(raw);
  return {
    demoMode: dataSource === 'supabase' ? false : parseDemoMode(raw),
    dataSource,
    supabaseUrl: supabaseUrl ? supabaseUrl.replace(/\/+$/, '') : null,
    supabaseAnonKey: anonKey ? anonKey : null,
    contractCheck: parseFlag(raw.VITE_CONTRACT_CHECK, raw.DEV === true || raw.MODE === 'test'),
    functionsEnabled: parseFlag(raw.VITE_FUNCTIONS_ENABLED, false),
    phoneVerification: parseFlag(raw.VITE_PHONE_VERIFICATION, false),
    turnstileSiteKey: raw.VITE_TURNSTILE_SITE_KEY?.trim() || null,
    mockLatency: parseLatency(raw),
    isTest: raw.MODE === 'test',
  };
}

export const env: AppEnv = parseEnv(import.meta.env);

export { validateBuildEnv } from './envValidation';
