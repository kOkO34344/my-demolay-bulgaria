/**
 * The error envelope every function answers with: `{ error: { status, key, field?, params?,
 * retryAfterSeconds? } }`. `key` is an i18n key present in both languages; no message text from a
 * database or a provider ever reaches a caller.
 */
export type ErrorStatus = 401 | 403 | 404 | 409 | 413 | 415 | 422 | 429 | 500 | 503;

export type ErrorParams = Record<string, string | number | boolean | null>;

export interface EdgeErrorOptions {
  field?: string | undefined;
  params?: ErrorParams | undefined;
  retryAfterSeconds?: number | undefined;
}

export class EdgeError extends Error {
  readonly key: string;
  readonly status: ErrorStatus;
  readonly field: string | undefined;
  readonly params: ErrorParams | undefined;
  readonly retryAfterSeconds: number | undefined;

  constructor(key: string, status: ErrorStatus, options: EdgeErrorOptions = {}) {
    super(key);
    this.name = 'EdgeError';
    this.key = key;
    this.status = status;
    this.field = options.field;
    this.params = options.params;
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

/** The same SQLSTATE to HTTP status table as supabase/errors.ts (a test keeps them equal). */
export const SQL_STATUSES: Readonly<Record<string, ErrorStatus>> = {
  PT401: 401,
  PT403: 403,
  PT404: 404,
  PT409: 409,
  PT422: 422,
  '23505': 409,
  '23514': 422,
};

const FALLBACK_KEYS: Readonly<Record<number, string>> = {
  401: 'edgeErrors.errors.unauthorized',
  403: 'edgeErrors.errors.forbidden',
  404: 'edgeErrors.errors.notFound',
  409: 'edgeErrors.errors.invalidRequest',
  422: 'edgeErrors.errors.invalidRequest',
};

const I18N_KEY = /^[a-zA-Z][\w-]*(\.[\w-]+)+$/;

export interface PostgrestLike {
  code?: string | null;
  message?: string | null;
  details?: string | null;
  hint?: string | null;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function detailOf(details: string | null | undefined): EdgeErrorOptions {
  if (!details) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(details);
  } catch {
    return {};
  }
  const object = record(parsed);
  if (!object) return {};
  const options: EdgeErrorOptions = {};
  if (typeof object.field === 'string') options.field = object.field;
  else {
    const names = Object.keys(object).filter((name) => name !== 'params');
    if (names.length === 1) options.field = names[0];
  }
  const params = record(object.params);
  if (params) {
    const scalars = Object.entries(params).filter(
      ([, v]) => v === null || ['string', 'number', 'boolean'].includes(typeof v),
    );
    if (scalars.length > 0) options.params = Object.fromEntries(scalars) as ErrorParams;
  }
  return options;
}

/** Maps a PostgREST error; an error that is not ours becomes `serverError` with no text of it. */
export function fromPostgrestError(error: PostgrestLike): EdgeError {
  const status = SQL_STATUSES[error.code ?? ''];
  if (status === undefined) return new EdgeError('edgeErrors.errors.serverError', 500);
  const message = error.message ?? '';
  const key = I18N_KEY.test(message)
    ? message
    : (FALLBACK_KEYS[status] ?? 'edgeErrors.errors.serverError');
  return new EdgeError(key, status, detailOf(error.details));
}

/** Anything thrown, as an EdgeError. */
export function toEdgeError(error: unknown): EdgeError {
  if (error instanceof EdgeError) return error;
  const object = record(error);
  if (object && typeof object.code === 'string') return fromPostgrestError(object);
  return new EdgeError('edgeErrors.errors.serverError', 500);
}

export function errorBody(error: EdgeError) {
  return {
    error: {
      status: error.status,
      key: error.key,
      ...(error.field !== undefined && { field: error.field }),
      ...(error.params !== undefined && { params: error.params }),
      ...(error.retryAfterSeconds !== undefined && {
        retryAfterSeconds: error.retryAfterSeconds,
      }),
    },
  };
}

export function errorResponse(error: unknown, headers: Record<string, string> = {}): Response {
  const edge = toEdgeError(error);
  return new Response(JSON.stringify(errorBody(edge)), {
    status: edge.status,
    headers: {
      ...headers,
      'Content-Type': 'application/json',
      ...(edge.retryAfterSeconds !== undefined && {
        'Retry-After': String(edge.retryAfterSeconds),
      }),
    },
  });
}
