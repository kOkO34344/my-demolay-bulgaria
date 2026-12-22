/// <reference types="node" />
/** supabase-js clients for Node-side tests: signed in by password as a fixture persona, or the service-role admin. */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { e2eCredentials, personaTable, stackEnv } from './env';

/** A storage object that keeps the session in memory only. */
function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  };
}

const nodeAuth = () => ({
  persistSession: true,
  autoRefreshToken: false,
  detectSessionInUrl: false,
  storage: memoryStorage(),
});

export interface PersonaSession {
  client: SupabaseClient;
  userId: string;
  accessToken: string;
}

/** A client signed in as the persona; throws the GoTrue error (a locked persona is refused with 403). */
export async function personaClient(key: string): Promise<SupabaseClient> {
  return (await personaSession(key)).client;
}

export async function personaSession(key: string): Promise<PersonaSession> {
  const record = personaTable()[key];
  if (!record) throw new Error(`unknown persona "${key}"`);
  const env = stackEnv();
  const client = createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, { auth: nodeAuth() });
  const { data, error } = await client.auth.signInWithPassword({
    email: record.email,
    password: e2eCredentials().password,
  });
  if (error) throw error;
  return { client, userId: data.user.id, accessToken: data.session.access_token };
}

/** The service-role client. Node only: the key is never put in a browser, a build or a log. */
export function adminClient(): SupabaseClient {
  const env = stackEnv();
  return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  }) as SupabaseClient;
}
