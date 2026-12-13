import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
  type AppError,
  type ForbiddenReason,
} from '@/data/errors';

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
];

function forbiddenReason(hint: string | null | undefined): ForbiddenReason {
  const found = FORBIDDEN_REASONS.find((reason) => reason === hint);
  return found ?? 'permission_denied';
}

/** Parses the optional JSON `detail` of a raised error into field -> i18n key messages. */
function fieldErrors(details: string | null | undefined): Record<string, string> {
  if (!details) return {};
  try {
    const parsed: unknown = JSON.parse(details);
    if (typeof parsed !== 'object' || parsed === null) return {};
    const out: Record<string, string> = {};
    for (const [field, value] of Object.entries(parsed)) {
      out[field] = typeof value === 'string' ? value : JSON.stringify(value);
    }
    return out;
  } catch {
    return {};
  }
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
      return new ConflictError(
        error.message && error.message.includes('.') ? error.message : undefined,
      );
    case 'PT422':
    case '23514':
      return new ValidationError(fieldErrors(error.details), error.message ?? undefined);
    default:
      return null;
  }
}
