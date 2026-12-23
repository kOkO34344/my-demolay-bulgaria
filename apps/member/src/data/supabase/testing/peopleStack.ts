/// <reference types="node" />
/**
 * Helpers of the integration tests of the people, waves, claims and minors adapters: a repository set
 * signed in as a fixture persona, and a few fictional people loaded the way the sysadmin script loads
 * them (`service_person_import`, service role). Every person is fictional (example.org, +359000...).
 */
import { createHash, randomBytes } from 'node:crypto';

import type { Repositories } from '@/data/repositories';
import { adminClient } from '@/test/stack/client';
import { e2eCredentials, personaTable, stackEnv } from '@/test/stack/env';

import { createSupabaseClient, createSwitchableStorage } from '../client';
import { createSupabaseRepositories } from '../index';
import type { SupabaseDeps } from '../rpc';
import { createUrlSigner } from '../storage';

const open: SupabaseDeps[] = [];

/** The repositories signed in as a persona; `functionsEnabled` stays off (no function is deployed here). */
export async function signIn(key: string): Promise<Repositories> {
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
    env: { contractCheck: true, functionsEnabled: false },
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
  return repositories;
}

export function disposeAll(): void {
  for (const deps of open) deps.signer.dispose();
}

export interface SeedPerson {
  firstNameEn: string;
  lastNameEn: string;
  firstNameBg?: string;
  lastNameBg?: string;
  memberType?: 'active' | 'senior' | 'advisor';
  chapterCode?: string;
  birthDate?: string | null;
  email?: string | null;
  demId?: string | null;
}

/** A run id, so a database that is not reset between runs never meets the same import key twice. */
export const runId = (): string => randomBytes(3).toString('hex');

/**
 * Loads fictional people and returns their record ids in the order given. The surname carries the run
 * id (a search finds exactly the people of this run).
 */
export async function seedPeople(people: SeedPerson[]): Promise<string[]> {
  const admin = adminClient();
  const actor = personaTable()['u-admin']?.id;
  const keys = people.map((person) => `m2d9-${person.lastNameEn}`.toLowerCase());
  const { error } = await admin.rpc('service_person_import', {
    p: {
      people: people.map((person, index) => ({
        core: {
          importKey: keys[index],
          demId: person.demId ?? null,
          firstNameEn: person.firstNameEn,
          lastNameEn: person.lastNameEn,
          firstNameBg: person.firstNameBg ?? null,
          lastNameBg: person.lastNameBg ?? null,
          memberType: person.memberType ?? 'active',
          chapterCode: person.chapterCode ?? 'CH-01',
          birthDate: person.birthDate === undefined ? '2007-05-05' : person.birthDate,
          email: person.email === undefined ? `${keys[index]}@example.org` : person.email,
          phone: `+359000${String(100000 + index)}`,
          source: 'manual',
          isFictional: true,
        },
        restricted: {},
        extraColumns: {},
        sourceHash: createHash('sha256')
          .update(keys[index] ?? '')
          .digest('hex'),
      })),
    },
    p_actor: actor,
  });
  if (error) throw new Error(`seed failed: ${error.code ?? ''} ${error.message}`);
  const sysadmin = await signIn('u-admin');
  const ids: string[] = [];
  for (const person of people) {
    const found = await sysadmin.people.list({ search: person.lastNameEn, pageSize: 5 });
    const id = found.items.find((row) => row.displayName.en.endsWith(person.lastNameEn))?.id;
    if (!id) throw new Error(`seeded person ${person.lastNameEn} was not found`);
    ids.push(id);
  }
  return ids;
}
