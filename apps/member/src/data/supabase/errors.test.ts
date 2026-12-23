import {
  AuthApiError,
  AuthRetryableFetchError,
  AuthSessionMissingError,
  AuthWeakPasswordError,
  FunctionsFetchError,
  FunctionsRelayError,
  StorageApiError,
  createClient,
} from '@supabase/supabase-js';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  ApiUnavailableError,
  ConflictError,
  ForbiddenError,
  NetworkError,
  NotFoundError,
  RateLimitedError,
  UnauthorizedError,
  UnknownError,
  ValidationError,
} from '@/data/errors';

import { fileTooLargeError, isNetworkFailure, toSupabaseError } from './errors';

/** A PostgREST error body as V11 recorded it for a raised SQL error. */
const sql = (
  code: string,
  message: string,
  details: string | null = null,
  hint: string | null = null,
) => ({
  code,
  message,
  details,
  hint,
});

afterEach(() => vi.restoreAllMocks());

describe('PostgREST errors (SQL)', () => {
  it('maps PT401 to Unauthorized', () => {
    expect(toSupabaseError(sql('PT401', 'dbCore.errors.unauthorized'))).toBeInstanceOf(
      UnauthorizedError,
    );
  });

  it('maps PT403 with the reason from the hint', () => {
    const plain = toSupabaseError(
      sql('PT403', 'dbCore.errors.forbidden', null, 'permission_denied'),
    );
    expect(plain).toBeInstanceOf(ForbiddenError);
    expect((plain as ForbiddenError).reason).toBe('permission_denied');
    const escalation = toSupabaseError(
      sql('PT403', 'dbCore.errors.forbidden', null, 'role_escalation'),
    );
    expect((escalation as ForbiddenError).reason).toBe('role_escalation');
  });

  it('maps the hint account_inactive of a real SQL error body (the session ends)', () => {
    const error = toSupabaseError(
      sql('PT403', 'dbCore.errors.forbidden', null, 'account_inactive'),
    );
    expect(error).toBeInstanceOf(ForbiddenError);
    expect((error as ForbiddenError).reason).toBe('account_inactive');
    expect(error.messageKey).toBe('common.errors.accountInactive');
  });

  it('maps PT404 to NotFound with the entity', () => {
    const error = toSupabaseError(sql('PT404', 'dbCore.errors.notFound'), {
      type: 'chapter',
      id: 'c1',
    });
    expect(error).toBeInstanceOf(NotFoundError);
    expect(error).toMatchObject({ entityType: 'chapter', entityId: 'c1' });
  });

  it('maps PT409 and 23505 to Conflict with the key only', () => {
    const conflict = toSupabaseError(sql('PT409', 'dbCore.errors.requestIdReused'));
    expect(conflict).toBeInstanceOf(ConflictError);
    expect((conflict as ConflictError).reasonKey).toBe('dbCore.errors.requestIdReused');
    const duplicate = toSupabaseError(
      sql('23505', 'duplicate key value violates unique constraint "x"'),
    );
    expect(duplicate).toBeInstanceOf(ConflictError);
    expect((duplicate as ConflictError).reasonKey).toBe('common.errors.conflict');
  });

  it('maps PT422 to field errors that are i18n keys', () => {
    const marker = toSupabaseError(
      sql('PT422', 'dbCore.errors.invalidInput', '{"nope": "notEditable"}'),
    );
    expect(marker).toBeInstanceOf(ValidationError);
    expect((marker as ValidationError).fieldErrors).toEqual({ nope: 'dbCore.errors.invalidInput' });
    const counted = toSupabaseError(sql('PT422', 'validation.tooLong', '{"bio": {"count": 1000}}'));
    expect((counted as ValidationError).fieldErrors).toEqual({
      bio: 'validation.tooLong|{"count":1000}',
    });
  });

  it('keeps a PGRST202 (unknown function or argument) a programming error, never NotFound', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const error = toSupabaseError(
      sql('PGRST202', 'Could not find the function public.nope(p_x) in the schema cache'),
      { type: 'chapter', id: 'c1' },
    );
    expect(error).toBeInstanceOf(UnknownError);
    expect(error).not.toBeInstanceOf(NotFoundError);
    expect(spy).toHaveBeenCalledOnce();
  });

  it('maps PGRST301 and expired-JWT messages to session_expired', () => {
    for (const body of [sql('PGRST301', 'JWT expired'), sql('', 'JWT expired')]) {
      const error = toSupabaseError(body);
      expect(error).toBeInstanceOf(UnauthorizedError);
      expect((error as UnauthorizedError).reason).toBe('session_expired');
    }
  });

  it('maps PGRST116 (no rows from .single()) to NotFound', () => {
    expect(
      toSupabaseError(sql('PGRST116', 'JSON object requested, multiple (or no) rows returned'), {
        type: 'x',
        id: '1',
      }),
    ).toBeInstanceOf(NotFoundError);
  });

  it('maps 22P02 to NotFound with an entity and to Validation without', () => {
    const body = sql('22P02', 'invalid input syntax for type uuid: "x"');
    expect(toSupabaseError(body, { type: 'member', id: 'x' })).toBeInstanceOf(NotFoundError);
    expect(toSupabaseError(body)).toBeInstanceOf(ValidationError);
  });

  it('never puts raw server text into a message', () => {
    const error = toSupabaseError(sql('XX000', 'secret internal text'));
    expect(error).toBeInstanceOf(UnknownError);
    expect(error.messageKey).toBe('common.errors.generic');
    const conflict = toSupabaseError(sql('PT409', 'Raw text with spaces'));
    expect(conflict.messageKey).toBe('common.errors.conflict');
  });
});

describe('GoTrue errors (V4, V5, V7)', () => {
  it('maps a wrong password to invalid_credentials', () => {
    const error = toSupabaseError(
      new AuthApiError('Invalid login credentials', 400, 'invalid_credentials'),
      undefined,
      { signIn: true },
    );
    expect(error).toBeInstanceOf(UnauthorizedError);
    expect((error as UnauthorizedError).reason).toBe('invalid_credentials');
  });

  it.each([
    ['account_pending', 'account_pending'],
    ['account_suspended', 'account_suspended'],
    ['account_expelled', 'account_expelled'],
  ])('maps the hook refusal %s (403, code unknown) to Forbidden', (message, reason) => {
    const error = toSupabaseError(new AuthApiError(message, 403, 'unknown'));
    expect(error).toBeInstanceOf(ForbiddenError);
    expect((error as ForbiddenError).reason).toBe(reason);
  });

  it('keeps account_missing generic: invalid credentials', () => {
    const error = toSupabaseError(new AuthApiError('account_missing', 403, 'unknown'));
    expect(error).toBeInstanceOf(UnauthorizedError);
    expect((error as UnauthorizedError).reason).toBe('invalid_credentials');
  });

  it('maps GoTrue rate limits with the seconds from the message and a generic key', () => {
    const error = toSupabaseError(
      new AuthApiError(
        'For security purposes, you can only request this after 4 seconds.',
        429,
        'over_sms_send_rate_limit',
      ),
    );
    expect(error).toBeInstanceOf(RateLimitedError);
    expect(error).toMatchObject({
      retryAfterSeconds: 4,
      messageKey: 'common.errors.tooManyRequests',
    });
    expect(error.params).toEqual({ count: 4 });
  });

  it('uses 60 seconds without a hint and the sign-in key for sign-in', () => {
    const generic = toSupabaseError(new AuthApiError('slow down', 429, 'over_request_rate_limit'));
    expect(generic).toMatchObject({
      retryAfterSeconds: 60,
      messageKey: 'common.errors.tooManyRequests',
    });
    const signIn = toSupabaseError(new AuthApiError('slow down', 429, 'unknown'), undefined, {
      signIn: true,
    });
    expect(signIn).toMatchObject({
      retryAfterSeconds: 60,
      messageKey: 'common.errors.rateLimited',
    });
    const email = toSupabaseError(new AuthApiError('x', 429, 'over_email_send_rate_limit'));
    expect(email).toBeInstanceOf(RateLimitedError);
  });

  it('reads a retry-after header when the error carries one', () => {
    const error = Object.assign(new AuthApiError('wait', 429, 'over_request_rate_limit'), {
      headers: new Headers({ 'retry-after': '17' }),
    });
    expect(toSupabaseError(error)).toMatchObject({ retryAfterSeconds: 17 });
  });

  it('maps password rules to newPassword field errors', () => {
    const weak = toSupabaseError(
      new AuthWeakPasswordError('Password should be at least 10 characters', 422, ['length']),
    );
    expect(weak).toBeInstanceOf(ValidationError);
    expect((weak as ValidationError).fieldErrors).toEqual({
      newPassword: 'validation.passwordTooWeak',
    });
    const same = toSupabaseError(new AuthApiError('same', 422, 'same_password'));
    expect((same as ValidationError).fieldErrors).toEqual({
      newPassword: 'validation.passwordSameAsCurrent',
    });
  });

  it('maps a wrong or expired code to the reset-code field error', () => {
    for (const code of ['otp_expired', 'invalid_otp']) {
      const error = toSupabaseError(new AuthApiError('Token has expired or is invalid', 403, code));
      expect((error as ValidationError).fieldErrors).toEqual({
        code: 'common.errors.invalidResetCode',
      });
    }
  });

  it('maps the reauthentication codes to Conflict(reauthRequired)', () => {
    for (const code of ['reauthentication_needed', 'reauthentication_not_valid']) {
      const error = toSupabaseError(new AuthApiError('reauth', 400, code));
      expect(error).toBeInstanceOf(ConflictError);
      expect((error as ConflictError).reasonKey).toBe('common.errors.reauthRequired');
    }
  });

  it('maps phone_exists and email_exists', () => {
    expect(toSupabaseError(new AuthApiError('exists', 422, 'phone_exists'))).toMatchObject({
      reasonKey: 'common.errors.phoneInUse',
    });
    expect(toSupabaseError(new AuthApiError('exists', 422, 'email_exists'))).toMatchObject({
      reasonKey: 'common.errors.emailInUse',
    });
  });

  it('maps sms_send_failed and the local stack\'s 500 "Unable to get SMS provider"', () => {
    expect(toSupabaseError(new AuthApiError('sms', 500, 'sms_send_failed'))).toMatchObject({
      reasonKey: 'common.errors.smsSendFailed',
    });
    const local = toSupabaseError(new AuthRetryableFetchError('Unable to get SMS provider', 500));
    expect(local).toBeInstanceOf(ConflictError);
    expect(local).toMatchObject({ reasonKey: 'common.errors.smsSendFailed' });
  });

  it('maps user_banned to account_suspended', () => {
    const error = toSupabaseError(new AuthApiError('banned', 403, 'user_banned'));
    expect((error as ForbiddenError).reason).toBe('account_suspended');
  });

  it('maps validation_failed and bad_json to an empty ValidationError', () => {
    for (const code of ['validation_failed', 'bad_json']) {
      const error = toSupabaseError(new AuthApiError('bad', 400, code));
      expect(error).toBeInstanceOf(ValidationError);
      expect((error as ValidationError).fieldErrors).toEqual({});
    }
  });

  it('maps a missing or unusable session to session_expired', () => {
    for (const error of [
      new AuthSessionMissingError(),
      new AuthApiError('gone', 401, 'session_not_found'),
      new AuthApiError('Invalid Refresh Token', 400, 'refresh_token_not_found'),
    ]) {
      const mapped = toSupabaseError(error);
      expect(mapped).toBeInstanceOf(UnauthorizedError);
      expect((mapped as UnauthorizedError).reason).toBe('session_expired');
    }
  });

  it('maps a fetch failure to NetworkError and an unknown code to UnknownError', () => {
    expect(toSupabaseError(new AuthRetryableFetchError('Failed to fetch', 0))).toBeInstanceOf(
      NetworkError,
    );
    expect(toSupabaseError(new AuthApiError('odd', 400, 'something_new'))).toBeInstanceOf(
      UnknownError,
    );
  });
});

describe('refusals of the send hooks (GoTrue forwards our key)', () => {
  it.each([
    'edgeErrors.errors.smsBudget',
    'edgeErrors.errors.deliveryFailed',
    'edgeErrors.errors.rateLimited',
  ])('keeps %s for a 429 AuthApiError', (key) => {
    const error = toSupabaseError(new AuthApiError(key, 429, 'unknown'));
    expect(error).toBeInstanceOf(RateLimitedError);
    expect(error.messageKey).toBe(key);
  });

  it.each([500, 503])(
    'keeps the key of a %i retryable fetch error, which is not a network failure',
    (status) => {
      const raw = new AuthRetryableFetchError('edgeErrors.errors.deliveryFailed', status);
      expect(isNetworkFailure(raw)).toBe(false);
      const error = toSupabaseError(raw);
      expect(error).toBeInstanceOf(ConflictError);
      expect(error.messageKey).toBe('edgeErrors.errors.deliveryFailed');
    },
  );

  it('leaves a failure without an edge key as before', () => {
    const error = toSupabaseError(new AuthRetryableFetchError('Error sending sms', 500));
    expect(error).toMatchObject({ reasonKey: 'common.errors.smsSendFailed' });
    expect(toSupabaseError(new AuthRetryableFetchError('boom', 503))).toBeInstanceOf(NetworkError);
  });
});

describe('storage and function errors', () => {
  it('maps 400 and 403 to Forbidden, 404 to NotFound, 413 to the size error', () => {
    expect(toSupabaseError(new StorageApiError('denied', 403, '403'))).toBeInstanceOf(
      ForbiddenError,
    );
    expect(
      toSupabaseError(
        new StorageApiError('new row violates row-level security policy', 400, '400'),
      ),
    ).toBeInstanceOf(ForbiddenError);
    expect(
      toSupabaseError(new StorageApiError('Object not found', 404, '404'), {
        type: 'file',
        id: 'a',
      }),
    ).toBeInstanceOf(NotFoundError);
    const size = toSupabaseError(new StorageApiError('Payload too large', 413, '413'));
    expect(size).toBeInstanceOf(ValidationError);
    expect((size as ValidationError).fieldErrors).toEqual({
      file: 'common.errors.fileTooLarge|{"max":50}',
    });
    const byMessage = toSupabaseError(
      new StorageApiError(
        'The object exceeded the maximum allowed size. Payload too large',
        400,
        '400',
      ),
    );
    expect((byMessage as ValidationError).fieldErrors.file).toContain('fileTooLarge');
  });

  it('maps statusCode 413 to the size error even when status says 400', () => {
    const mapped = toSupabaseError(new StorageApiError('Object too big', 400, '413'));
    expect(mapped).toBeInstanceOf(ValidationError);
    expect((mapped as ValidationError).fieldErrors.file).toContain('fileTooLarge');
  });

  it('names the limit that was used in the size message', () => {
    expect(fileTooLargeError(2).fieldErrors).toEqual({
      file: 'common.errors.fileTooLarge|{"max":2}',
    });
    const mapped = toSupabaseError(
      new StorageApiError('Payload too large', 413, '413'),
      undefined,
      {
        maxUploadMb: 10,
      },
    );
    expect((mapped as ValidationError).fieldErrors.file).toBe(
      'common.errors.fileTooLarge|{"max":10}',
    );
  });

  it('reports a storage call without an answer as a network failure', async () => {
    // The real client makes the error here: storage-js does not export its class through supabase-js.
    const client = createClient('https://example.test', 'publishable-key', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: () => Promise.reject(new TypeError('Failed to fetch')) },
    });
    const { error } = await client.storage.from('resources').upload('a/b.pdf', new Blob(['x']));
    expect(error?.name).toBe('StorageUnknownError');
    expect(toSupabaseError(error)).toBeInstanceOf(NetworkError);
  });

  it('leaves an unclassified storage error to UnknownError', () => {
    expect(toSupabaseError(new StorageApiError('teapot', 418, '418'))).toBeInstanceOf(UnknownError);
  });

  it('maps function transport failures', () => {
    expect(toSupabaseError(new FunctionsFetchError(new TypeError('x')))).toBeInstanceOf(
      NetworkError,
    );
    expect(toSupabaseError(new FunctionsRelayError(new Error('relay')))).toBeInstanceOf(
      ApiUnavailableError,
    );
  });
});

describe('network failures and passthrough', () => {
  it('recognises fetch failures however they arrive', () => {
    expect(isNetworkFailure(new TypeError('Failed to fetch'))).toBe(true);
    expect(
      isNetworkFailure({ code: '', message: 'TypeError: Failed to fetch', details: '', hint: '' }),
    ).toBe(true);
    expect(isNetworkFailure(new AuthRetryableFetchError('x', 0))).toBe(true);
    expect(isNetworkFailure(new AuthRetryableFetchError('x', 500))).toBe(false);
    expect(isNetworkFailure(sql('PT403', 'dbCore.errors.forbidden'))).toBe(false);
    expect(toSupabaseError(new TypeError('Failed to fetch'))).toBeInstanceOf(NetworkError);
  });

  it('returns an AppError unchanged and wraps anything else', () => {
    const own = new NotFoundError('x', '1');
    expect(toSupabaseError(own)).toBe(own);
    expect(toSupabaseError('a string')).toBeInstanceOf(UnknownError);
    expect(toSupabaseError(null)).toBeInstanceOf(UnknownError);
  });
});
