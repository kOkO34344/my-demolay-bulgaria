import type { SupabaseClient } from '@supabase/supabase-js';
import type { ZodType } from 'zod';

import type { Database } from '@db/generated/database.types';

import { currentRequestId } from '../requestId';
import { checkContract } from './dto';
import { isNetworkFailure, toSupabaseError, type ErrorEntity } from './errors';
import type { SwitchableStorage } from './client';
import type { UrlSigner } from './storage';

/** The environment flags the adapter reads (a subset of `AppEnv`). */
export interface SupabaseEnv {
  /** Parse every RPC result against its contract (dev, tests, e2e; off in production). */
  contractCheck: boolean;
  /** Call the edge functions; off means "not connected yet". */
  functionsEnabled: boolean;
}

/** What every adapter function receives: the client, the flags, the session storage and the signer. */
export interface SupabaseDeps {
  client: SupabaseClient<Database>;
  env: SupabaseEnv;
  storage: SwitchableStorage;
  signer: UrlSigner;
}

export interface RpcOptions<T> {
  /** The entity the call is about; used for `NotFoundError(type, id)` and malformed ids. */
  entity?: ErrorEntity;
  /** An audited write: adds `p_request_id` (last) and retries once on a network failure. */
  audited?: boolean;
  /** Strict contract of the result (`@db/contracts/*`), checked when `env.contractCheck`. */
  contract?: ZodType<T>;
}

interface RpcResponse {
  data: unknown;
  error: unknown;
}
type RpcCaller = { rpc(name: string, args: Record<string, unknown>): PromiseLike<RpcResponse> };

/** SQLSTATEs of a transaction Postgres rolled back for a concurrency reason; retrying is safe. */
const TRANSIENT_CONFLICTS = new Set(['40P01', '40001']);

function isTransientConflict(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && TRANSIENT_CONFLICTS.has(code);
}

/**
 * Calls a database function and returns its result. `void` becomes `undefined`, `setof jsonb` stays
 * an array and `jsonb` an object. Errors are mapped by `errors.ts`.
 *
 * An audited call reads `currentRequestId()` synchronously (before the first `await`, so call it
 * before any `await` of your own) and sends it as the last argument `p_request_id`; the same id is
 * reused by the one retry that follows a network failure, so SQL replays instead of writing twice.
 * A deadlock (`40P01`) or serialization failure (`40001`) also gets that one retry: Postgres rolled the
 * losing transaction back, and two audited writes can deadlock on the audit lock when two people save
 * at the same moment. Nothing else is retried.
 */
export async function callRpc<T = unknown>(
  deps: SupabaseDeps,
  name: string,
  args: Record<string, unknown> = {},
  options: RpcOptions<T> = {},
): Promise<T> {
  const payload: Record<string, unknown> = { ...args };
  if (options.audited) payload.p_request_id = currentRequestId() ?? null;

  const caller = deps.client as unknown as RpcCaller;
  const attempt = async (): Promise<RpcResponse> => {
    try {
      return await caller.rpc(name, payload);
    } catch (error) {
      return { data: null, error };
    }
  };

  let response = await attempt();
  if (
    response.error &&
    options.audited &&
    (isNetworkFailure(response.error) || isTransientConflict(response.error))
  ) {
    response = await attempt();
  }
  if (response.error) throw toSupabaseError(response.error, options.entity);

  const data = response.data ?? undefined;
  if (deps.env.contractCheck && options.contract) checkContract(name, options.contract, data);
  return data as T;
}
