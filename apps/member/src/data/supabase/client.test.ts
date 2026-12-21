import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createSupabaseClient, createSwitchableStorage } from './client';
import { AUTH_STORAGE_KEY } from './constants';

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});
afterEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe('switchable storage', () => {
  it('writes to localStorage when remember is true and removes any copy in sessionStorage', () => {
    const storage = createSwitchableStorage();
    window.sessionStorage.setItem(AUTH_STORAGE_KEY, 'old');
    storage.setRemember(true);
    storage.setItem(AUTH_STORAGE_KEY, 'value');
    expect(window.localStorage.getItem(AUTH_STORAGE_KEY)).toBe('value');
    expect(window.sessionStorage.getItem(AUTH_STORAGE_KEY)).toBeNull();
  });

  it('writes to sessionStorage when remember is false and removes any copy in localStorage', () => {
    const storage = createSwitchableStorage();
    window.localStorage.setItem(AUTH_STORAGE_KEY, 'old');
    storage.setRemember(false);
    storage.setItem(AUTH_STORAGE_KEY, 'value');
    expect(window.sessionStorage.getItem(AUTH_STORAGE_KEY)).toBe('value');
    expect(window.localStorage.getItem(AUTH_STORAGE_KEY)).toBeNull();
  });

  it('reads sessionStorage first, then localStorage', () => {
    const storage = createSwitchableStorage();
    expect(storage.getItem(AUTH_STORAGE_KEY)).toBeNull();
    window.localStorage.setItem(AUTH_STORAGE_KEY, 'local');
    expect(storage.getItem(AUTH_STORAGE_KEY)).toBe('local');
    window.sessionStorage.setItem(AUTH_STORAGE_KEY, 'session');
    expect(storage.getItem(AUTH_STORAGE_KEY)).toBe('session');
  });

  it('keeps a session where it lives until a sign-in chooses (a refresh after a reload)', () => {
    const storage = createSwitchableStorage();
    window.sessionStorage.setItem(AUTH_STORAGE_KEY, 'one');
    storage.setItem(AUTH_STORAGE_KEY, 'two');
    expect(window.sessionStorage.getItem(AUTH_STORAGE_KEY)).toBe('two');
    expect(window.localStorage.getItem(AUTH_STORAGE_KEY)).toBeNull();
    window.sessionStorage.clear();
    window.localStorage.setItem(AUTH_STORAGE_KEY, 'three');
    storage.setItem(AUTH_STORAGE_KEY, 'four');
    expect(window.localStorage.getItem(AUTH_STORAGE_KEY)).toBe('four');
  });

  it('clear removes the session and its derived keys from both areas', () => {
    const storage = createSwitchableStorage();
    for (const area of [window.localStorage, window.sessionStorage]) {
      area.setItem(AUTH_STORAGE_KEY, 'x');
      area.setItem(`${AUTH_STORAGE_KEY}-code-verifier`, 'y');
      area.setItem('unrelated', 'keep');
    }
    storage.clear();
    for (const area of [window.localStorage, window.sessionStorage]) {
      expect(area.getItem(AUTH_STORAGE_KEY)).toBeNull();
      expect(area.getItem(`${AUTH_STORAGE_KEY}-code-verifier`)).toBeNull();
      expect(area.getItem('unrelated')).toBe('keep');
    }
  });

  it('removeItem removes from both areas', () => {
    const storage = createSwitchableStorage();
    window.localStorage.setItem(AUTH_STORAGE_KEY, 'a');
    window.sessionStorage.setItem(AUTH_STORAGE_KEY, 'b');
    storage.removeItem(AUTH_STORAGE_KEY);
    expect(window.localStorage.getItem(AUTH_STORAGE_KEY)).toBeNull();
    expect(window.sessionStorage.getItem(AUTH_STORAGE_KEY)).toBeNull();
  });
});

describe('switchable storage without a window', () => {
  it('falls back to memory', () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
    // @ts-expect-error simulating Node, where there is no window
    delete globalThis.window;
    try {
      const storage = createSwitchableStorage();
      expect(storage.getItem(AUTH_STORAGE_KEY)).toBeNull();
      storage.setItem(AUTH_STORAGE_KEY, 'memory');
      expect(storage.getItem(AUTH_STORAGE_KEY)).toBe('memory');
      storage.clear();
      expect(storage.getItem(AUTH_STORAGE_KEY)).toBeNull();
    } finally {
      if (original) Object.defineProperty(globalThis, 'window', original);
    }
  });
});

describe('createSupabaseClient', () => {
  const env = { supabaseUrl: 'http://127.0.0.1:54321', supabaseAnonKey: 'sb_publishable_test' };

  it('builds a client from the URL and the publishable key', () => {
    const client = createSupabaseClient(env, { autoRefreshToken: false });
    expect(client.auth).toBeDefined();
    expect(typeof client.rpc).toBe('function');
  });

  it('refuses to build without configuration', () => {
    expect(() => createSupabaseClient({ supabaseUrl: null, supabaseAnonKey: null })).toThrow(
      /not configured/,
    );
    expect(() => createSupabaseClient({ ...env, supabaseAnonKey: null })).toThrow();
  });

  it('stores the session under AUTH_STORAGE_KEY in the storage it was given', async () => {
    const stored = new Map<string, string>();
    const client = createSupabaseClient(env, {
      autoRefreshToken: false,
      storage: {
        getItem: (key) => stored.get(key) ?? null,
        setItem: (key, value) => void stored.set(key, value),
        removeItem: (key) => void stored.delete(key),
      },
    });
    // Starting a PKCE flow writes the code verifier under the same key prefix.
    await client.auth.resetPasswordForEmail('nobody@example.invalid').catch(() => undefined);
    expect([...stored.keys()].every((key) => key.startsWith(AUTH_STORAGE_KEY))).toBe(true);
  });
});
