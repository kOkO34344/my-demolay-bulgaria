import { createClient } from '@supabase/supabase-js';

import { ImportAbort } from './readCsv.ts';

/**
 * The Supabase service client. `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` come from the
 * environment only, never from a file in the repository, and are never printed.
 */
export interface ServiceEnv {
  url: string;
  key: string;
}

export function readServiceEnv(env: Record<string, string | undefined>): ServiceEnv {
  const url = env.SUPABASE_URL?.trim() ?? '';
  const key = env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? '';
  const missing = [
    url === '' ? 'SUPABASE_URL' : '',
    key === '' ? 'SUPABASE_SERVICE_ROLE_KEY' : '',
  ].filter(Boolean);
  if (missing.length > 0) {
    throw new ImportAbort('Environment variables are missing', missing);
  }
  return { url, key };
}

/** The project reference: the first label of the host (`<ref>.supabase.co`). */
export function projectRef(url: string): string {
  try {
    return new URL(url).hostname.split('.')[0] ?? '';
  } catch {
    return '';
  }
}

export interface ServiceClient {
  rpc: (fn: string, args: Record<string, unknown>) => Promise<unknown>;
  /** The user id of the sysadmin by email; the database checks `system.manage` on every call. */
  resolveActor: (email: string) => Promise<string>;
}

export function createServiceClient(env: ServiceEnv): ServiceClient {
  const supabase = createClient(env.url, env.key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return {
    async rpc(fn, args) {
      const { data, error } = await supabase.rpc(fn, args);
      if (error) {
        // The message names the failure, not the payload.
        throw new ImportAbort(`The database refused ${fn}`, [
          error.code ?? 'no code',
          error.message,
        ]);
      }
      return data;
    },
    async resolveActor(email) {
      const wanted = email.trim().toLowerCase();
      for (let page = 1; page <= 50; page += 1) {
        const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 200 });
        if (error) throw new ImportAbort('The actor could not be looked up', [error.message]);
        const hit = data.users.find((u) => u.email?.toLowerCase() === wanted);
        if (hit) return hit.id;
        if (data.users.length < 200) break;
      }
      throw new ImportAbort('The actor email matches no account');
    },
  };
}
