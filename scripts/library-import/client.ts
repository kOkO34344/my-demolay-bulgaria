import { createClient } from '@supabase/supabase-js';

import { ImportAbort } from './parse.ts';

export { projectRef, readServiceEnv } from '../events-import/client.ts';

export interface LibraryClient {
  rpc: (fn: string, args: Record<string, unknown>) => Promise<unknown>;
  /** True when the object already exists in the private resources bucket (its path carries the digest of its bytes). */
  exists: (objectPath: string) => Promise<boolean>;
  upload: (objectPath: string, bytes: Buffer, contentType: string) => Promise<void>;
  resolveActor: (email: string) => Promise<string>;
}

/** The service client. Errors carry the code only: a database message can quote the rejected row. */
export function createLibraryClient(env: { url: string; key: string }): LibraryClient {
  const supabase = createClient(env.url, env.key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const bucket = () => supabase.storage.from('resources');
  return {
    async rpc(fn, args) {
      const { data, error } = await supabase.rpc(fn, args);
      if (error) throw new ImportAbort(`The database refused ${fn}`, [error.code ?? 'no code']);
      return data;
    },
    async exists(objectPath) {
      const slash = objectPath.lastIndexOf('/');
      const { data, error } = await bucket().list(objectPath.slice(0, slash), {
        search: objectPath.slice(slash + 1),
        limit: 10,
      });
      if (error) throw new ImportAbort('A storage lookup was refused', [error.name]);
      return data.some((o) => o.name === objectPath.slice(slash + 1));
    },
    async upload(objectPath, bytes, contentType) {
      const { error } = await bucket().upload(objectPath, bytes, { contentType, upsert: true });
      if (error) throw new ImportAbort('A file upload was refused', [error.name]);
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
