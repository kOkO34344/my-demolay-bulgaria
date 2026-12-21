/* eslint-disable @typescript-eslint/require-await -- the fake mirrors an async client */
import { FunctionsHttpError, type Session as AuthSession } from '@supabase/supabase-js';

import type { SupabaseDeps, SupabaseEnv } from '../rpc';
import { createSwitchableStorage } from '../client';
import { createUrlSigner } from '../storage';
import { authSessionFixture, USER_ID } from './fixtures';

/**
 * A fake of the parts of `SupabaseClient` the adapter uses, for unit tests (no network, no stack).
 * `createFakeSupabase({ rpc: { get_me: () => meFixture() } })` returns the `deps` to hand to a
 * repository factory and a `calls` log to assert on: RPC name and arguments (`p_*`, the request id
 * last), table reads with their filters, auth, storage and function calls.
 *
 * A handler returns the data, or `fail({ code, message, details, hint })` for a database error, or
 * throws (a thrown value is reported as the error, like a failed fetch). A function that is not
 * configured answers like PostgREST does for an unknown name (`PGRST202`), so a typo in an RPC name
 * fails the test.
 */

export interface FakeFailure {
  readonly __fakeFailure: true;
  readonly error: unknown;
}

/** An error result. For a database error pass `{ code: 'PT403', message, details, hint }`. */
export function fail(error: unknown): FakeFailure {
  return { __fakeFailure: true, error };
}

const isFailure = (value: unknown): value is FakeFailure =>
  typeof value === 'object' && value !== null && '__fakeFailure' in value;

export type FakeRpcHandler = (
  args: Record<string, unknown>,
  call: { name: string; requestId: string | null },
) => unknown;

export interface TableQuery {
  table: string;
  columns: string;
  filters: Array<{ op: string; column: string; value: unknown }>;
  order: Array<{ column: string; ascending: boolean }>;
  limit: number | null;
}
export type FakeTable = unknown[] | ((query: TableQuery) => unknown);

export interface FakeAuthOptions {
  /** The stored session; `null` means signed out. Default: a session for `userId`. */
  session?: AuthSession | null;
  signInWithPassword?: (credentials: { email: string; password: string }) => unknown;
  getSessionError?: unknown;
  signOutError?: unknown;
  refreshSession?: () => unknown;
}

export interface FakeStorageOptions {
  /** URL for a path; `null` for a path that cannot be signed (the default is a unique fake URL). */
  signedUrl?: (bucket: string, path: string) => string | null;
  /** Reject a whole `createSignedUrls` call. */
  signError?: unknown;
  upload?: (bucket: string, path: string, body: Blob, options: unknown) => FakeFailure | void;
  remove?: (bucket: string, paths: string[]) => FakeFailure | void;
}

export interface FakeOptions {
  rpc?: Record<string, unknown>;
  tables?: Record<string, FakeTable>;
  auth?: FakeAuthOptions;
  storage?: FakeStorageOptions;
  functions?: Record<string, (body: unknown) => unknown>;
  env?: Partial<SupabaseEnv>;
  /** The signed-in user (default `USER_ID`). */
  userId?: string;
  /** The clock of the signed-URL cache. */
  now?: () => number;
}

export type FakeCall =
  | { kind: 'rpc'; name: string; args: Record<string, unknown> }
  | { kind: 'from'; table: string; query: TableQuery }
  | { kind: 'auth'; method: string; args: unknown }
  | { kind: 'storage'; bucket: string; method: string; args: unknown[] }
  | { kind: 'function'; name: string; body: unknown };

export interface FakeSupabase {
  deps: SupabaseDeps;
  calls: FakeCall[];
  /** The RPC calls, optionally of one function. */
  rpcCalls(name?: string): Array<{ name: string; args: Record<string, unknown> }>;
  /** Replaces the stored session (what `getSession` returns). */
  setSession(session: AuthSession | null): void;
  /** Delivers a GoTrue event to `onAuthStateChange` listeners. */
  emitAuthEvent(event: string, session: AuthSession | null): void;
}

function matches(row: unknown, filter: TableQuery['filters'][number]): boolean {
  const value = (row as Record<string, unknown>)[filter.column];
  switch (filter.op) {
    case 'eq':
      return value === filter.value;
    case 'neq':
      return value !== filter.value;
    case 'is':
      return value === filter.value || (filter.value === null && value === undefined);
    case 'in':
      return Array.isArray(filter.value) && filter.value.includes(value);
    default:
      return true;
  }
}

export function createFakeSupabase(options: FakeOptions = {}): FakeSupabase {
  const calls: FakeCall[] = [];
  const userId = options.userId ?? USER_ID;
  let session: AuthSession | null =
    options.auth?.session === undefined ? authSessionFixture(userId) : options.auth.session;
  const authListeners = new Set<(event: string, session: AuthSession | null) => void>();
  let urlCounter = 0;

  const rpc = async (name: string, args: Record<string, unknown> = {}) => {
    calls.push({ kind: 'rpc', name, args });
    const handler = options.rpc?.[name];
    if (handler === undefined) {
      return {
        data: null,
        error: {
          code: 'PGRST202',
          message: `Could not find the function public.${name} in the schema cache`,
          details: null,
          hint: null,
        },
      };
    }
    try {
      const requestId = typeof args.p_request_id === 'string' ? args.p_request_id : null;
      const value =
        typeof handler === 'function'
          ? await (handler as FakeRpcHandler)(args, { name, requestId })
          : handler;
      return isFailure(value)
        ? { data: null, error: value.error }
        : { data: value ?? null, error: null };
    } catch (error) {
      return { data: null, error };
    }
  };

  const from = (table: string) => {
    const query: TableQuery = { table, columns: '*', filters: [], order: [], limit: null };
    const builder: Record<string, unknown> = {
      select(columns = '*') {
        query.columns = columns;
        return builder;
      },
      order(column: string, opts?: { ascending?: boolean }) {
        query.order.push({ column, ascending: opts?.ascending ?? true });
        return builder;
      },
      limit(count: number) {
        query.limit = count;
        return builder;
      },
      then(resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) {
        calls.push({ kind: 'from', table, query: { ...query } });
        const source = options.tables?.[table];
        let result: unknown;
        if (source === undefined) {
          result = {
            data: null,
            error: { code: '42P01', message: `no table ${table}`, details: null, hint: null },
          };
        } else {
          const raw = typeof source === 'function' ? source(query) : source;
          if (isFailure(raw)) result = { data: null, error: raw.error };
          else {
            const rows = Array.isArray(raw)
              ? raw.filter((row) => query.filters.every((f) => matches(row, f)))
              : raw;
            result = { data: rows, error: null };
          }
        }
        return Promise.resolve(result).then(resolve, reject);
      },
    };
    for (const op of ['eq', 'neq', 'is', 'in', 'gt', 'gte', 'lt', 'lte', 'like', 'ilike']) {
      builder[op] = (column: string, value: unknown) => {
        query.filters.push({ op, column, value });
        return builder;
      };
    }
    return builder;
  };

  const auth = {
    async getSession() {
      calls.push({ kind: 'auth', method: 'getSession', args: null });
      if (options.auth?.getSessionError) {
        return { data: { session: null }, error: options.auth.getSessionError };
      }
      return { data: { session }, error: null };
    },
    async signInWithPassword(credentials: { email: string; password: string }) {
      calls.push({ kind: 'auth', method: 'signInWithPassword', args: credentials });
      if (options.auth?.signInWithPassword) {
        const value = options.auth.signInWithPassword(credentials);
        if (isFailure(value)) return { data: { user: null, session: null }, error: value.error };
        if (value && typeof value === 'object' && 'access_token' in value) {
          session = value as AuthSession;
        }
      } else {
        session = authSessionFixture(userId);
      }
      return { data: { user: session?.user ?? null, session }, error: null };
    },
    async signOut(args?: unknown) {
      calls.push({ kind: 'auth', method: 'signOut', args });
      session = null;
      return { error: options.auth?.signOutError ?? null };
    },
    async refreshSession() {
      calls.push({ kind: 'auth', method: 'refreshSession', args: null });
      const value = options.auth?.refreshSession?.();
      if (isFailure(value)) return { data: { session: null, user: null }, error: value.error };
      return { data: { session, user: session?.user ?? null }, error: null };
    },
    onAuthStateChange(listener: (event: string, session: AuthSession | null) => void) {
      authListeners.add(listener);
      return { data: { subscription: { unsubscribe: () => authListeners.delete(listener) } } };
    },
  };

  const storageApi = {
    from(bucket: string) {
      return {
        async createSignedUrls(paths: string[], expiresIn: number) {
          calls.push({
            kind: 'storage',
            bucket,
            method: 'createSignedUrls',
            args: [paths, expiresIn],
          });
          if (options.storage?.signError) return { data: null, error: options.storage.signError };
          const data = paths.map((path) => {
            const url = options.storage?.signedUrl
              ? options.storage.signedUrl(bucket, path)
              : `https://fake.test/storage/v1/object/sign/${bucket}/${path}?token=t${(urlCounter += 1)}`;
            return url
              ? { error: null, path, signedURL: url, signedUrl: url }
              : { error: 'Object not found', path, signedURL: null, signedUrl: null };
          });
          return { data, error: null };
        },
        async upload(path: string, body: Blob, uploadOptions?: unknown) {
          calls.push({
            kind: 'storage',
            bucket,
            method: 'upload',
            args: [path, body, uploadOptions],
          });
          const result = options.storage?.upload?.(bucket, path, body, uploadOptions);
          return isFailure(result)
            ? { data: null, error: result.error }
            : { data: { path }, error: null };
        },
        async remove(paths: string[]) {
          calls.push({ kind: 'storage', bucket, method: 'remove', args: [paths] });
          const result = options.storage?.remove?.(bucket, paths);
          return isFailure(result)
            ? { data: null, error: result.error }
            : { data: [], error: null };
        },
      };
    },
  };

  const functions = {
    async invoke(name: string, init: { body: unknown }) {
      calls.push({ kind: 'function', name, body: init.body });
      const handler = options.functions?.[name];
      if (!handler) {
        return {
          data: null,
          error: new FunctionsHttpError(
            new Response(JSON.stringify({ error: 'not found' }), { status: 404 }),
          ),
        };
      }
      try {
        const value = handler(init.body);
        if (isFailure(value)) return { data: null, error: value.error };
        return { data: value, error: null };
      } catch (error) {
        return { data: null, error };
      }
    },
  };

  const client = { rpc, from, auth, storage: storageApi, functions };
  const typedClient = client as unknown as SupabaseDeps['client'];
  const storage = createSwitchableStorage();
  const deps: SupabaseDeps = {
    client: typedClient,
    env: { contractCheck: true, functionsEnabled: true, ...options.env },
    storage,
    signer: createUrlSigner(typedClient, options.now ? { now: options.now } : {}),
  };

  return {
    deps,
    calls,
    rpcCalls: (name) =>
      calls
        .filter((c): c is Extract<FakeCall, { kind: 'rpc' }> => c.kind === 'rpc')
        .filter((c) => name === undefined || c.name === name)
        .map(({ name: n, args }) => ({ name: n, args })),
    setSession: (next) => {
      session = next;
    },
    emitAuthEvent: (event, next) => {
      for (const listener of authListeners) listener(event, next);
    },
  };
}

/** A function error as supabase-js reports it: `FunctionsHttpError` whose `context` is the Response. */
export function functionHttpError(status: number, body: unknown): FakeFailure {
  return fail(new FunctionsHttpError(new Response(JSON.stringify(body), { status })));
}
