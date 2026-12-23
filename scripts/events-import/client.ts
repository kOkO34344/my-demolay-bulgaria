import { createClient } from '@supabase/supabase-js';

import { ImportAbort } from './parse.ts';

export interface EventsClient {
  rpc: (fn: string, args: Record<string, unknown>) => Promise<unknown>;
  /** Uploads (or replaces) one JPEG in the private event-images bucket. */
  upload: (objectPath: string, bytes: Buffer) => Promise<void>;
  resolveActor: (email: string) => Promise<string>;
}

export function readServiceEnv(env: Record<string, string | undefined>): {
  url: string;
  key: string;
} {
  const url = env.SUPABASE_URL?.trim() ?? '';
  const key = env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? '';
  const missing = [
    url === '' ? 'SUPABASE_URL' : '',
    key === '' ? 'SUPABASE_SERVICE_ROLE_KEY' : '',
  ].filter(Boolean);
  if (missing.length > 0) throw new ImportAbort('Environment variables are missing', missing);
  return { url, key };
}

/** The first label of the host (`<ref>.supabase.co`; `127` for a local stack). */
export function projectRef(url: string): string {
  try {
    return new URL(url).hostname.split('.')[0] ?? '';
  } catch {
    return '';
  }
}

/** The service client. Errors carry the code only: a database message can quote the rejected row. */
export function createEventsClient(env: { url: string; key: string }): EventsClient {
  const supabase = createClient(env.url, env.key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return {
    async rpc(fn, args) {
      const { data, error } = await supabase.rpc(fn, args);
      if (error) throw new ImportAbort(`The database refused ${fn}`, [error.code ?? 'no code']);
      return data;
    },
    async upload(objectPath, bytes) {
      const { error } = await supabase.storage
        .from('event-images')
        .upload(objectPath, bytes, { contentType: 'image/jpeg', upsert: true });
      if (error) throw new ImportAbort('A photo upload was refused', [error.name]);
    },
    async resolveActor(email) {
      const wanted = email.trim().toLowerCase();
      for (let page = 1; page <= 50; page += 1) {
        const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 200 });
        if (error) throw new ImportAbort('The actor could not be looked up');
        const hit = data.users.find((u) => u.email?.toLowerCase() === wanted);
        if (hit) return hit.id;
        if (data.users.length < 200) break;
      }
      throw new ImportAbort('The actor email matches no account');
    },
  };
}
