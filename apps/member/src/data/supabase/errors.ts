import {
  ApiUnavailableError,
  ConflictError,
  ForbiddenError,
  isAppError,
  NetworkError,
  NotFoundError,
  RateLimitedError,
  UnauthorizedError,
  UnknownError,
  ValidationError,
  type AppError,
  type ForbiddenReason,
} from '@/data/errors';
import { mapSqlError, type SqlErrorLike } from '@db/errors';

/**
 * Turns whatever supabase-js hands back (a PostgREST error object, an `AuthError`, a
 * `StorageError`, a `FunctionsError` or a thrown `TypeError`) into one of the app's typed errors.
 * Never puts raw server text into a message: only i18n keys reach `messageKey`.
 *
 * GoTrue error codes handled here (M4a.0 V4, V5 and V7 observed every one; a code that is not in
 * the table falls through to `UnknownError`):
 *
 * | status | code                                   | result                                              |
 * |--------|----------------------------------------|-----------------------------------------------------|
 * | 400    | invalid_credentials                    | Unauthorized(invalid_credentials)                   |
 * | 403    | unknown, message account_missing       | Unauthorized(invalid_credentials) (hook, generic)   |
 * | 403    | unknown, message account_pending       | Forbidden(account_pending)                          |
 * | 403    | unknown, message account_suspended     | Forbidden(account_suspended)                        |
 * | 403    | unknown, message account_expelled      | Forbidden(account_expelled)                         |
 * | 429    | over_*_rate_limit and any 429          | RateLimited(retry-after / message / 60)             |
 * | 422    | weak_password                          | Validation({ newPassword })                         |
 * | 422    | same_password                          | Validation({ newPassword })                         |
 * | 403    | otp_expired, invalid_otp               | Validation({ code: invalidResetCode })              |
 * | 400    | reauthentication_needed / _not_valid   | Conflict(reauthRequired)                            |
 * | 422    | phone_exists                           | Conflict(phoneInUse)                                |
 * | 422    | email_exists                           | Conflict(emailInUse)                                |
 * | 500    | sms_send_failed, "SMS provider" (V7)   | Conflict(smsSendFailed)                             |
 * | any    | message `edgeErrors.errors.*` (hooks)  | Conflict(message); 429: RateLimited(message)        |
 * | 403    | user_banned                            | Forbidden(account_suspended)                        |
 * | 4xx    | validation_failed, bad_json            | Validation({})                                      |
 * | 401    | session_not_found, bad_jwt,            | Unauthorized(session_expired)                       |
 * |        | refresh_token_not_found / _already_used|                                                     |
 */

export interface ErrorEntity {
  type: string;
  id: string;
}

export interface ErrorOptions {
  /** `signInWithPassword`: a 429 keeps the default sign-in key instead of the generic one. */
  signIn?: boolean;
  /** The limit named in a "file too large" message, in MB. Default: the project limit (50). */
  maxUploadMb?: number;
}

/** The project-wide Storage limit in MB (see `PROJECT_UPLOAD_LIMIT` in storage.ts). */
const DEFAULT_MAX_UPLOAD_MB = 50;

const DEFAULT_RETRY_SECONDS = 60;

interface ErrorShape {
  name?: unknown;
  message?: unknown;
  code?: unknown;
  status?: unknown;
  statusCode?: unknown;
  details?: unknown;
  hint?: unknown;
  headers?: unknown;
  __isAuthError?: unknown;
  __isStorageError?: unknown;
}

const asShape = (error: unknown): ErrorShape =>
  typeof error === 'object' && error !== null ? error : {};
const str = (value: unknown): string => (typeof value === 'string' ? value : '');

/** Builds the size error of `storage.ts` (the `key|{json}` form of M4a decision 11). */
export function fileTooLargeError(maxMb: number): ValidationError {
  return new ValidationError({ file: `common.errors.fileTooLarge|{"max":${maxMb}}` });
}

/**
 * True when the request never reached the server (or no answer came back): fetch failures,
 * `AuthRetryableFetchError` without a status, `FunctionsFetchError`. The one retry of an audited
 * RPC (`rpc.ts`) happens only for these.
 */
export function isNetworkFailure(error: unknown): boolean {
  const e = asShape(error);
  const name = str(e.name);
  const message = str(e.message);
  if (error instanceof TypeError) return true;
  if (name === 'FunctionsFetchError') return true;
  if (name === 'AuthRetryableFetchError') {
    // A real network failure has no HTTP status (status 0 or undefined); a 500 does.
    return !e.status;
  }
  if (e.__isAuthError === true || e.__isStorageError === true) return false;
  // postgrest-js reports a failed fetch as an error object with an empty code.
  if (typeof e.code === 'string' && e.code !== '') return false;
  return /^(TypeError|FetchError|NetworkError)\b|Failed to fetch|fetch failed|Load failed|NetworkError when attempting|ECONNREFUSED|ECONNRESET|ENOTFOUND/i.test(
    message,
  );
}

function retryAfterSeconds(error: ErrorShape): number {
  const headers = error.headers;
  let header: string | null | undefined;
  if (headers && typeof (headers as { get?: unknown }).get === 'function') {
    header = (headers as { get(name: string): string | null }).get('retry-after');
  } else if (headers && typeof headers === 'object') {
    const value = (headers as Record<string, unknown>)['retry-after'];
    header = typeof value === 'string' ? value : undefined;
  }
  const fromHeader = Number(header);
  if (header && Number.isFinite(fromHeader) && fromHeader > 0) return Math.ceil(fromHeader);
  const fromMessage = /(\d+)\s*seconds?/i.exec(str(error.message));
  if (fromMessage) return Number(fromMessage[1]);
  return DEFAULT_RETRY_SECONDS;
}

function forbidden(reason: ForbiddenReason): ForbiddenError {
  return new ForbiddenError(reason);
}

const GOTRUE_RATE_LIMIT_CODES = new Set([
  'over_request_rate_limit',
  'over_email_send_rate_limit',
  'over_sms_send_rate_limit',
]);
const HOOK_REFUSALS: Record<string, () => AppError> = {
  account_missing: () => new UnauthorizedError('invalid_credentials'),
  account_pending: () => forbidden('account_pending'),
  account_suspended: () => forbidden('account_suspended'),
  account_expelled: () => forbidden('account_expelled'),
};
const SESSION_CODES = new Set([
  'session_not_found',
  'session_expired',
  'bad_jwt',
  'no_authorization',
  'refresh_token_not_found',
  'refresh_token_already_used',
]);

function fromAuthError(error: ErrorShape, options: ErrorOptions): AppError | null {
  const code = str(error.code);
  const message = str(error.message);
  const status = typeof error.status === 'number' ? error.status : undefined;
  const name = str(error.name);

  // A send hook that refuses (M4b.4): GoTrue forwards its message, our i18n key, with its status.
  // A 500 or 503 comes as a retryable fetch error, which is not a network failure.
  if (status && message.startsWith('edgeErrors.errors.')) {
    return status === 429
      ? new RateLimitedError(retryAfterSeconds(error), message)
      : new ConflictError(message);
  }

  if (name === 'AuthRetryableFetchError') {
    if (!status) return new NetworkError();
    if (status === 500 && /sms/i.test(message)) {
      return new ConflictError('common.errors.smsSendFailed');
    }
    return new NetworkError();
  }
  if (name === 'AuthSessionMissingError') return new UnauthorizedError('session_expired');

  // The access-token hook refuses with HTTP 403, code 'unknown' and the reason as the message.
  if (status === 403) {
    const refusal = HOOK_REFUSALS[message];
    if (refusal) return refusal();
  }
  if (status === 429 || GOTRUE_RATE_LIMIT_CODES.has(code)) {
    return new RateLimitedError(
      retryAfterSeconds(error),
      options.signIn ? undefined : 'common.errors.tooManyRequests',
    );
  }
  switch (code) {
    case 'invalid_credentials':
      return new UnauthorizedError('invalid_credentials');
    case 'weak_password':
      return new ValidationError({ newPassword: 'validation.passwordTooWeak' });
    case 'same_password':
      return new ValidationError({ newPassword: 'validation.passwordSameAsCurrent' });
    case 'mfa_verification_failed':
    case 'mfa_challenge_expired':
      return new ValidationError({ code: 'mfa.errors.invalidCode' });
    case 'otp_expired':
    case 'invalid_otp':
      return new ValidationError({ code: 'common.errors.invalidResetCode' });
    case 'reauthentication_needed':
    case 'reauthentication_not_valid':
      return new ConflictError('common.errors.reauthRequired');
    case 'phone_exists':
      return new ConflictError('common.errors.phoneInUse');
    case 'email_exists':
      return new ConflictError('common.errors.emailInUse');
    case 'sms_send_failed':
      return new ConflictError('common.errors.smsSendFailed');
    case 'user_banned':
      return forbidden('account_suspended');
    case 'validation_failed':
    case 'bad_json':
      return new ValidationError({});
    default:
      break;
  }
  if (SESSION_CODES.has(code)) return new UnauthorizedError('session_expired');
  return null;
}

function fromStorageError(
  error: ErrorShape,
  entity: ErrorEntity | undefined,
  options: ErrorOptions,
): AppError | null {
  // storage-js wraps a failed fetch (no answer from the server) in this class, without a status.
  if (error.name === 'StorageUnknownError') return new NetworkError();
  const status = typeof error.status === 'number' ? error.status : Number(error.statusCode);
  const message = str(error.message);
  // storage-js puts the HTTP code in `statusCode` (a string) and may also carry a different `status`
  // (e.g. 400 for the same oversized upload): the size error must win over the permission mapping.
  if (
    String(error.statusCode) === '413' ||
    status === 413 ||
    /payload too large|entity too large/i.test(message)
  ) {
    return fileTooLargeError(options.maxUploadMb ?? DEFAULT_MAX_UPLOAD_MB);
  }
  if (status === 400 || status === 403) return forbidden('permission_denied');
  if (status === 404) return new NotFoundError(entity?.type ?? 'file', entity?.id ?? '');
  if (status === 401) return new UnauthorizedError('session_expired');
  return null;
}

function fromPostgrestError(error: ErrorShape, entity: ErrorEntity | undefined): AppError | null {
  const sql: SqlErrorLike = {
    code: str(error.code),
    message: str(error.message),
    details: typeof error.details === 'string' ? error.details : null,
    hint: typeof error.hint === 'string' ? error.hint : null,
  };
  const mapped = mapSqlError(sql, entity);
  if (mapped) return mapped;

  const code = str(error.code);
  const message = str(error.message);
  if (code === 'PGRST301' || code === 'PGRST303' || /jwt expired/i.test(message)) {
    return new UnauthorizedError('session_expired');
  }
  if (code === 'PGRST116') return new NotFoundError(entity?.type ?? 'entity', entity?.id ?? '');
  if (code === 'PGRST202') {
    // An unknown function or argument name: a programming error, never "not found".
    console.error('rpc: the function or one of its arguments is unknown to PostgREST', {
      code,
      hint: sql.hint,
    });
    return new UnknownError(new Error('PGRST202'));
  }
  if (code === '22P02') {
    return entity ? new NotFoundError(entity.type, entity.id) : new ValidationError({});
  }
  return null;
}

/**
 * Maps any error to a typed `AppError`. Unknown shapes become `UnknownError` (also what
 * `withTypedErrors` does with anything it is given).
 */
export function toSupabaseError(
  error: unknown,
  entity?: ErrorEntity,
  options: ErrorOptions = {},
): AppError {
  if (isAppError(error)) return error;
  const shape = asShape(error);
  const name = str(shape.name);

  if (shape.__isAuthError === true || name.startsWith('Auth')) {
    return fromAuthError(shape, options) ?? new UnknownError(error);
  }
  if (shape.__isStorageError === true || name.startsWith('Storage')) {
    return fromStorageError(shape, entity, options) ?? new UnknownError(error);
  }
  if (name === 'FunctionsFetchError') return new NetworkError();
  if (name === 'FunctionsRelayError') return new ApiUnavailableError('functions');
  if (isNetworkFailure(error)) return new NetworkError();
  return fromPostgrestError(shape, entity) ?? new UnknownError(error);
}
