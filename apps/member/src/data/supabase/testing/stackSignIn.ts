import type { Repositories } from '@/data/repositories';
import { e2eCredentials, personaTable, stackEnv } from '@/test/stack/env';

import { createSupabaseClient, createSwitchableStorage } from '../client';
import { createSupabaseRepositories } from '../index';
import type { SupabaseDeps } from '../rpc';
import { createUrlSigner } from '../storage';

/**
 * Signs a fixture persona in through the real adapter against the local stack (integration tests
 * only). `onboarding_skip` is called so the onboarding gate never matters. Call `closeSignIns()`
 * in `afterAll`.
 */
const open: SupabaseDeps[] = [];

export interface SignedIn {
  repositories: Repositories;
  deps: SupabaseDeps;
}

export async function signInPersona(
  key: string,
  options: { functionsEnabled?: boolean } = {},
): Promise<SignedIn> {
  const record = personaTable()[key];
  if (!record) throw new Error(`unknown persona ${key}`);
  const env = stackEnv();
  const storage = createSwitchableStorage();
  const client = createSupabaseClient(
    { supabaseUrl: env.SUPABASE_URL, supabaseAnonKey: env.SUPABASE_ANON_KEY },
    { storage, autoRefreshToken: false },
  );
  const deps: SupabaseDeps = {
    client,
    env: { contractCheck: true, functionsEnabled: options.functionsEnabled ?? false },
    storage,
    signer: createUrlSigner(client),
  };
  open.push(deps);
  const repositories = createSupabaseRepositories(deps);
  await repositories.auth.login({
    username: record.email,
    password: e2eCredentials().password,
    remember: true,
  });
  await deps.client.rpc('onboarding_skip');
  return { repositories, deps };
}

/** An anonymous client (no session), for the RPCs the anon key may call. */
export function anonymousDeps(options: { functionsEnabled?: boolean } = {}): SupabaseDeps {
  const env = stackEnv();
  const storage = createSwitchableStorage();
  const client = createSupabaseClient(
    { supabaseUrl: env.SUPABASE_URL, supabaseAnonKey: env.SUPABASE_ANON_KEY },
    { storage, autoRefreshToken: false },
  );
  const deps: SupabaseDeps = {
    client,
    env: { contractCheck: true, functionsEnabled: options.functionsEnabled ?? false },
    storage,
    signer: createUrlSigner(client),
  };
  open.push(deps);
  return deps;
}

export function closeSignIns(): void {
  for (const deps of open.splice(0)) deps.signer.dispose();
}
