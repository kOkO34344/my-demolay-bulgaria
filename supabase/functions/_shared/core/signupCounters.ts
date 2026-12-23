/** `service_counter_take`, as `signup` and `invitation-email` use it: a refusal becomes a 429. */
import { EdgeError, fromPostgrestError, type PostgrestLike } from './errors.ts';
import { counterKey } from './hmac.ts';

export interface RpcClient {
  rpc(
    fn: string,
    args: Record<string, unknown>,
  ): PromiseLike<{ data: unknown; error: PostgrestLike | null }>;
}

/** The data of an RPC; a database error keeps its status and key. */
export async function callRpc(
  client: RpcClient,
  fn: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const { data, error } = await client.rpc(fn, args);
  if (error) throw fromPostgrestError(error);
  return data;
}

export interface CounterRequest {
  kind: string;
  /** An address, phone, IP, user id or `all`; only its keyed hash leaves the function. */
  subject: string;
  max: number;
  unit: 'hour' | 'day';
  /** The error key when refused. */
  key?: string;
}

/**
 * The one spelling of a phone number in a counter subject: its digits. `signup` holds `+<digits>` and
 * GoTrue sends the digits only, and both have to reach the same limit.
 */
export const counterPhone = (phone: string): string => phone.replace(/\D/g, '');

export async function takeCounter(
  client: RpcClient,
  pepper: string,
  request: CounterRequest,
  now: () => number,
): Promise<void> {
  const answer = (await callRpc(client, 'service_counter_take', {
    p_kind: request.kind,
    p_subject: await counterKey(pepper, request.kind, request.subject),
    p_max: request.max,
    p_unit: request.unit,
  })) as { allowed: boolean; resetsAt: string };
  if (!answer.allowed) {
    throw new EdgeError(request.key ?? 'edgeErrors.errors.rateLimited', 429, {
      retryAfterSeconds: Math.max(1, Math.ceil((Date.parse(answer.resetsAt) - now()) / 1000)),
    });
  }
}
