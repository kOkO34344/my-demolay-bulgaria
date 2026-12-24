import type { ZodType } from 'zod';

import {
  avatarResizeRequestSchema,
  avatarResizeResponseSchema,
  functionErrorBodySchema,
  type AvatarResizeResponse,
  type FunctionErrorBody,
} from '@db/contracts/functions';

import {
  ApiUnavailableError,
  ConflictError,
  ForbiddenError,
  NetworkError,
  NotFoundError,
  RateLimitedError,
  ServiceError,
  UnauthorizedError,
  UnknownError,
  ValidationError,
  type AppError,
} from '@/data/errors';
import { vmsg } from '@/i18n/validation';

import { toSupabaseError } from './errors';
import { emitSessionEvent } from './session';
import type { SupabaseDeps } from './rpc';

interface InvokeResult {
  data: unknown;
  error: unknown;
}
type FunctionsCaller = {
  functions: { invoke(name: string, options: { body: unknown }): PromiseLike<InvokeResult> };
};

const DEFAULT_RETRY_SECONDS = 60;

/** Reads the JSON error body of a failed function call (`error.context` is the `Response`). */
async function readErrorBody(error: unknown): Promise<{ status: number; body: unknown }> {
  const context = (error as { context?: unknown } | null)?.context;
  if (context && typeof context === 'object' && 'status' in context) {
    const response = context as Response;
    try {
      return { status: response.status, body: (await response.clone().json()) as unknown };
    } catch {
      return { status: response.status, body: null };
    }
  }
  return { status: 0, body: null };
}

/** The typed error of a function's `{ error: { status, key, ... } }` body. */
function fromErrorBody(name: string, body: FunctionErrorBody['error']): AppError {
  const { status, key, params, field, retryAfterSeconds } = body;
  const message = params && Object.keys(params).length > 0 ? vmsg(key, scalarParams(params)) : key;
  switch (status) {
    case 401:
      return new UnauthorizedError('session_expired');
    case 403:
      return new ForbiddenError('permission_denied', undefined, key);
    case 404:
      return new NotFoundError(name, '');
    case 409:
      return new ConflictError(key, scalarParams(params));
    case 413:
    case 415:
    case 422:
      return field ? new ValidationError({ [field]: message }) : new ValidationError({}, key);
    case 429:
      return new RateLimitedError(retryAfterSeconds ?? DEFAULT_RETRY_SECONDS, key);
    case 500:
    case 503:
      // `avatar-resize` keeps the upload when it is unavailable, whatever the reason.
      return key === 'edgeErrors.errors.notConfigured' || name === 'avatar-resize'
        ? new ApiUnavailableError(name)
        : new ServiceError(key, scalarParams(params));
    default:
      return new ApiUnavailableError(name);
  }
}

function scalarParams(
  params: Record<string, string | number | boolean | null> | undefined,
): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(params ?? {})) {
    if (typeof value === 'string' || typeof value === 'number') out[key] = value;
    else if (typeof value === 'boolean') out[key] = String(value);
  }
  return out;
}

/**
 * Calls an edge function (M4b implements them; M4a defines the contracts) and parses the success
 * body with `schema`, always (not only when `contractCheck` is on): a function that answers
 * something else is a bug, and its answer never reaches a screen.
 *
 * Without `env.functionsEnabled`, or when the gateway answers 404 (the function is not deployed),
 * it throws `ApiUnavailableError(name)`: the screens show "not connected yet". A 401 refreshes the
 * session once and tries again; a second 401 signs the user out.
 */
export async function invokeFunction<T>(
  deps: SupabaseDeps,
  name: string,
  body: unknown,
  schema: ZodType<T>,
): Promise<T> {
  if (!deps.env.functionsEnabled) throw new ApiUnavailableError(name);
  const caller = deps.client as unknown as FunctionsCaller;

  const attempt = async (): Promise<
    { ok: true; data: unknown } | { ok: false; status: number; body: unknown }
  > => {
    let result: InvokeResult;
    try {
      result = await caller.functions.invoke(name, { body });
    } catch (error) {
      throw toSupabaseError(error);
    }
    if (!result.error) return { ok: true, data: result.data };
    const name_ = (result.error as { name?: unknown }).name;
    if (name_ === 'FunctionsFetchError') throw new NetworkError();
    if (name_ === 'FunctionsRelayError') throw new ApiUnavailableError(name);
    return { ok: false, ...(await readErrorBody(result.error)) };
  };

  let outcome = await attempt();
  if (!outcome.ok && outcome.status === 401) {
    const { error } = await deps.client.auth.refreshSession();
    if (!error) outcome = await attempt();
    if (error || (!outcome.ok && outcome.status === 401)) {
      await deps.client.auth.signOut({ scope: 'local' }).catch(() => undefined);
      deps.storage.clear();
      deps.signer.clear();
      emitSessionEvent({ type: 'signed_out' });
      throw new UnauthorizedError('session_expired');
    }
  }
  if (!outcome.ok) {
    if (outcome.status === 404 && !isFunctionErrorBody(outcome.body, 404)) {
      throw new ApiUnavailableError(name);
    }
    const parsed = functionErrorBodySchema.safeParse(outcome.body);
    if (parsed.success) throw fromErrorBody(name, parsed.data.error);
    // Any 5xx (or an unreadable error) without the error shape means the function is not usable.
    throw new ApiUnavailableError(name);
  }

  const parsed = schema.safeParse(outcome.data);
  if (!parsed.success) {
    console.error(`contract: function ${name}`, parsed.error.issues);
    throw new UnknownError(new Error(`function ${name} answered an unexpected body`));
  }
  return parsed.data;
}

function isFunctionErrorBody(body: unknown, status: number): boolean {
  const parsed = functionErrorBodySchema.safeParse(body);
  return parsed.success && parsed.data.error.status === status;
}

/**
 * `avatar-resize`: a square copy of an uploaded picture, without EXIF data. The function removes the
 * original, so the returned path is the one to store.
 */
export function resizeAvatar(deps: SupabaseDeps, path: string): Promise<AvatarResizeResponse> {
  return invokeFunction(
    deps,
    'avatar-resize',
    avatarResizeRequestSchema.parse({ path }),
    avatarResizeResponseSchema,
  );
}

/**
 * `avatar-resize` with a bucket: the same function cleans event and post photos (no EXIF or GPS, at most 1600
 * pixels, the whole picture). It removes the original, so the returned path is the one to store.
 */
export function cleanPhoto(
  deps: SupabaseDeps,
  bucket: 'event-images' | 'post-photos',
  path: string,
): Promise<AvatarResizeResponse> {
  return invokeFunction(
    deps,
    'avatar-resize',
    avatarResizeRequestSchema.parse({ path, bucket }),
    avatarResizeResponseSchema,
  );
}
