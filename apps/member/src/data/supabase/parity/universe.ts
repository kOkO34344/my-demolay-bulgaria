/// <reference types="node" />
/**
 * Helpers of the visibility parity test (M4a.13): signed-in adapters for the fixture personas, the universe of every
 * post, event and resource as `u-admin` sees it, and what each persona gets back from the list RPCs.
 */
import type { z } from 'zod';

import type { announcementViewDbSchema } from '@db/contracts/content';
import { postListDbSchema } from '@db/contracts/content';
import { eventListSchema } from '@db/contracts/events';
import { resourceListSchema } from '@db/contracts/resources';

import type { Subject } from '@/domain';
import { e2eCredentials, personaTable, stackEnv } from '@/test/stack/env';

import { createSupabaseClient, createSwitchableStorage } from '../client';
import { createSupabaseRepositories } from '../index';
import { fetchAllPages } from '../paging';
import { callRpc, type SupabaseDeps } from '../rpc';
import { assembleSession } from '../session';
import { createUrlSigner } from '../storage';

export type PostRow = z.output<typeof announcementViewDbSchema>;
export type EventRow = z.output<typeof eventListSchema>['items'][number];
export type ResourceRow = z.output<typeof resourceListSchema>['items'][number];

export interface Universe {
  posts: PostRow[];
  events: EventRow[];
  resources: ResourceRow[];
}

export interface PersonaView {
  key: string;
  subject: Subject;
  posts: Set<string>;
  events: Set<string>;
  resources: Set<string>;
}

const open: SupabaseDeps[] = [];

/** A client and deps signed in by password as the persona (the adapter's own login path, in Node). */
export async function signInDeps(key: string): Promise<SupabaseDeps> {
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
  return deps;
}

export function disposeAll(): void {
  for (const deps of open.splice(0)) deps.signer.dispose();
}

const PAGE = 100;

/** Every post, event and resource the caller may read, all pages, every status, archived included. */
export async function fetchVisible(deps: SupabaseDeps): Promise<Universe> {
  const posts = await fetchAllPages(
    (request) =>
      callRpc(
        deps,
        'list_posts',
        { p_query: { page: request.page, pageSize: request.pageSize } },
        { contract: postListDbSchema },
      ),
    { pageSize: PAGE, maxItems: 5000 },
  );
  const events = await fetchAllPages(
    ({ offset }) =>
      callRpc(
        deps,
        'list_events',
        { p_query: { when: 'all', limit: PAGE, offset } },
        { contract: eventListSchema },
      ),
    { pageSize: PAGE, maxItems: 5000 },
  );
  const resources = await fetchAllPages(
    (request) =>
      callRpc(
        deps,
        'list_resources',
        { p_include_archived: true, p_page: request.page, p_page_size: 50 },
        { contract: resourceListSchema },
      ),
    { pageSize: 50, maxItems: 5000 },
  );
  return { posts, events, resources };
}

/** The persona's subject (through `assembleSession`) and the ids the list RPCs return for it. */
export async function personaView(key: string): Promise<PersonaView> {
  const deps = await signInDeps(key);
  const { data } = await deps.client.auth.getSession();
  if (!data.session) throw new Error(`no session for ${key}`);
  const session = await assembleSession(deps, data.session);
  const seen = await fetchVisible(deps);
  return {
    key,
    subject: session.subject,
    posts: new Set(seen.posts.map((row) => row.id)),
    events: new Set(seen.events.map((row) => row.id)),
    resources: new Set(seen.resources.map((row) => row.id)),
  };
}

/** The ids in `a` but not in `b`. */
export function difference(a: Iterable<string>, b: ReadonlySet<string>): string[] {
  return [...a].filter((id) => !b.has(id));
}
