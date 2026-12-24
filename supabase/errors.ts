import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
  type AppError,
  type ForbiddenReason,
} from '@/data/errors';
import { vmsg, type ValidationParams } from '@/i18n/validation';

/**
 * The single table that maps a database SQLSTATE to the app's typed errors (shared with the M4
 * repository adapter). PostgREST maps `PTxxx` SQLSTATEs to HTTP status `xxx`; every error is raised
 * through the `internal.raise_*` helpers: `message` is an i18n key, `detail` is optional JSON
 * `{"field": ..., "params": {...}}` and `hint` carries the reason of a PT403.
 */
export interface SqlErrorLike {
  code?: string | null;
  message?: string | null;
  details?: string | null;
  hint?: string | null;
}

export interface SqlErrorRow {
  /** SQLSTATE raised by the helper. */
  readonly sqlstate: string;
  /** HTTP status PostgREST answers with. */
  readonly http: number;
  /** The `internal.raise_*` helper that raises it (absent for native codes mapped in the adapter). */
  readonly helper?: string;
  readonly appError: string;
}

export const SQL_ERRORS: readonly SqlErrorRow[] = [
  { sqlstate: 'PT401', http: 401, helper: 'raise_unauthorized', appError: 'UnauthorizedError' },
  { sqlstate: 'PT403', http: 403, helper: 'raise_forbidden', appError: 'ForbiddenError' },
  { sqlstate: 'PT404', http: 404, helper: 'raise_not_found', appError: 'NotFoundError' },
  { sqlstate: 'PT409', http: 409, helper: 'raise_conflict', appError: 'ConflictError' },
  { sqlstate: 'PT422', http: 422, helper: 'raise_validation', appError: 'ValidationError' },
  { sqlstate: '23505', http: 409, appError: 'ConflictError' },
  { sqlstate: '23514', http: 422, appError: 'ValidationError' },
] as const;

/** The helper names the table expects `…000020_errors_clock_helpers.sql` to define. */
export const RAISE_HELPERS: readonly string[] = SQL_ERRORS.flatMap((row) =>
  row.helper ? [row.helper] : [],
);

const FORBIDDEN_REASONS: readonly ForbiddenReason[] = [
  'permission_denied',
  'role_escalation',
  'self_action',
  'invalid_transition',
  // Raised as `raise_forbidden(..., 'account_inactive')` when `app.is_active()` is false: a live
  // token of an account that was locked meanwhile (RPCs of every domain, 21 migrations).
  'account_inactive',
];

function forbiddenReason(hint: string | null | undefined): ForbiddenReason {
  const found = FORBIDDEN_REASONS.find((reason) => reason === hint);
  return found ?? 'permission_denied';
}

/** An i18n key such as `validation.required` or `dbCore.errors.invalidInput` (never raw SQL text). */
const I18N_KEY = /^[a-zA-Z][\w-]*(\.[\w-]+)+$/;

/** The SQL markers that have a `validation.*` key of their own; any other marker uses the error's key. */
const MARKER_KEYS: Readonly<Record<string, string>> = {
  invalid: 'validation.invalid',
  required: 'validation.required',
};

function asI18nKey(value: string | null | undefined): string | undefined {
  return value && I18N_KEY.test(value) ? value : undefined;
}

function isParams(value: unknown): value is ValidationParams {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length > 0 &&
    Object.values(value).every((v) => typeof v === 'number' || typeof v === 'string')
  );
}

/**
 * Turns the optional JSON `detail` of a raised error into field -> message, in the format the zod
 * schemas use (src/i18n/validation.ts `vmsg`), so a ValidationError always carries i18n keys
 * (M4a decision 11):
 * - an i18n key value stays as it is (`{"translations.en.title": "messages.validation.x"}`);
 * - a marker becomes `validation.<marker>` when that key exists (`invalid`, `required`), otherwise
 *   the error's own key (`{"nope": "notEditable"}` with `dbCore.errors.invalidInput`);
 * - a params object becomes the error's key with params (`{"bio": {"count": 1000}}` with
 *   `validation.tooLong` gives `validation.tooLong|{"count":1000}`);
 * - `{"field": "x"}` alone means the whole error belongs to field `x`, always, except for a bare marker
 *   word (`required`, `invalid`); a dotted `x` such as `categories.events` is a field name, not an i18n key;
 * - anything else (arrays, nested objects, a malformed detail) gives the error's key.
 */
export function fieldErrors(
  details: string | null | undefined,
  message?: string | null,
): Record<string, string> {
  if (!details) return {};
  const fallback = asI18nKey(message) ?? 'validation.invalid';
  let parsed: unknown;
  try {
    parsed = JSON.parse(details);
  } catch {
    return {};
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
  const entries = Object.entries(parsed);
  const [only] = entries;
  if (
    entries.length === 1 &&
    only?.[0] === 'field' &&
    typeof only[1] === 'string' &&
    !Object.hasOwn(MARKER_KEYS, only[1])
  ) {
    return { [only[1]]: fallback };
  }
  const out: Record<string, string> = {};
  for (const [field, value] of entries) {
    if (typeof value === 'string') {
      out[field] =
        asI18nKey(value) ??
        (Object.hasOwn(MARKER_KEYS, value) ? MARKER_KEYS[value] : undefined) ??
        fallback;
    } else if (isParams(value)) {
      out[field] = vmsg(fallback, value);
    } else {
      out[field] = fallback;
    }
  }
  return out;
}

/**
 * The scalar values of a conflict's JSON `detail` as message params (`{ filledAt }` of a placeholder that was filled in
 * already, M2i). Anything that is not a flat JSON object of strings and numbers is dropped.
 */
export function conflictParams(
  details: string | null | undefined,
): Record<string, string | number> | undefined {
  if (!details) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(details);
  } catch {
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined;
  const out: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (typeof value === 'string' || typeof value === 'number') out[key] = value;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Maps a database error to a typed app error, or null when it is not one of ours. */
export function mapSqlError(
  error: SqlErrorLike,
  entity: { type: string; id: string } = { type: 'entity', id: '' },
): AppError | null {
  switch (error.code) {
    case 'PT401':
      return new UnauthorizedError('not_authenticated');
    case 'PT403':
      return new ForbiddenError(forbiddenReason(error.hint));
    case 'PT404':
      return new NotFoundError(entity.type, entity.id);
    case 'PT409':
    case '23505':
      return new ConflictError(asI18nKey(error.message), conflictParams(error.details));
    case 'PT422':
    case '23514':
      return new ValidationError(
        fieldErrors(error.details, error.message),
        asI18nKey(error.message),
      );
    default:
      return null;
  }
}
