import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@db/generated/database.types';

import { AUTH_STORAGE_KEY } from './constants';

/** The part of the app environment the client needs (a subset of `AppEnv`). */
export interface ClientEnv {
  supabaseUrl: string | null;
  supabaseAnonKey: string | null;
}

/** The storage object supabase-js keeps the session in (the subset of `Storage` it uses). */
export interface AuthStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface SwitchableStorage extends AuthStorage {
  /**
   * Choose where the session is written: `true` = `localStorage` ("remember me"), `false` =
   * `sessionStorage`. The choice of the last sign-in wins; until one is made the session stays
   * wherever it already lives (so a refresh after a reload keeps the area it was loaded from).
   */
  setRemember(remember: boolean): void;
  /** Removes the session from both areas (sign-out). */
  clear(): void;
}

/** The session key and the keys supabase-js derives from it (the PKCE verifier, the user copy). */
const OWN_KEYS = [
  AUTH_STORAGE_KEY,
  `${AUTH_STORAGE_KEY}-code-verifier`,
  `${AUTH_STORAGE_KEY}-user`,
] as const;

function browserArea(name: 'sessionStorage' | 'localStorage'): AuthStorage | null {
  try {
    if (typeof window === 'undefined') return null;
    const area = window[name];
    // Touching the area throws in some privacy modes; probe once.
    area.getItem(AUTH_STORAGE_KEY);
    return area;
  } catch {
    return null;
  }
}

/**
 * Reads `sessionStorage` first, then `localStorage`; writes to the area chosen by `setRemember`
 * (and removes the key from the other, so a session never lives in two places). Without a `window`
 * (Node tests) or when storage is blocked, it falls back to memory.
 */
export function createSwitchableStorage(): SwitchableStorage {
  const memory = new Map<string, string>();
  let remember: boolean | null = null;

  const session = (): AuthStorage | null => browserArea('sessionStorage');
  const local = (): AuthStorage | null => browserArea('localStorage');

  return {
    getItem(key) {
      const s = session();
      const l = local();
      if (!s && !l) return memory.get(key) ?? null;
      return s?.getItem(key) ?? l?.getItem(key) ?? null;
    },
    setItem(key, value) {
      const s = session();
      const l = local();
      if (!s && !l) {
        memory.set(key, value);
        return;
      }
      const toSession = remember === null ? s?.getItem(key) != null : !remember;
      const target = toSession ? (s ?? l) : (l ?? s);
      const other = target === s ? l : s;
      target?.setItem(key, value);
      if (other && other !== target) other.removeItem(key);
    },
    removeItem(key) {
      memory.delete(key);
      session()?.removeItem(key);
      local()?.removeItem(key);
    },
    setRemember(value) {
      remember = value;
    },
    clear() {
      for (const key of OWN_KEYS) {
        memory.delete(key);
        session()?.removeItem(key);
        local()?.removeItem(key);
      }
      remember = null;
    },
  };
}

export interface CreateClientOptions {
  /** The switchable session storage (one per app). Default: a new one. */
  storage?: AuthStorage;
  /** Tests turn the refresh timer off. Default true. */
  autoRefreshToken?: boolean;
}

/**
 * The one supabase-js client of the app. Only the project URL and the publishable (anon) key are
 * ever passed in: a service-role key must never reach the browser.
 *
 * `flowType: 'pkce'` (M4a.0 V17: the 6-digit recovery code works with both flow types);
 * `detectSessionInUrl: false` because the app never uses magic links.
 */
export function createSupabaseClient(
  env: ClientEnv,
  options: CreateClientOptions = {},
): SupabaseClient<Database> {
  if (!env.supabaseUrl || !env.supabaseAnonKey) {
    throw new Error('Supabase is not configured: set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY');
  }
  return createClient<Database>(env.supabaseUrl, env.supabaseAnonKey, {
    auth: {
      storageKey: AUTH_STORAGE_KEY,
      storage: options.storage ?? createSwitchableStorage(),
      persistSession: true,
      autoRefreshToken: options.autoRefreshToken ?? true,
      detectSessionInUrl: false,
      flowType: 'pkce',
    },
    global: { headers: { 'x-client-info': 'mdb-member' } },
  });
}
