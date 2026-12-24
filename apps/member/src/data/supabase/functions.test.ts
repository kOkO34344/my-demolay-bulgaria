import { FunctionsFetchError } from '@supabase/supabase-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { invitationEmailResponseSchema } from '@db/contracts/functions';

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
} from '@/data/errors';

import { invokeFunction } from './functions';
import { subscribeSessionEvents } from './session';
import { createFakeSupabase, fail, functionHttpError } from './testing/fakeClient';

afterEach(() => vi.restoreAllMocks());

const body = { invitationId: '00000000-0000-4000-8000-000000000001', token: 't' };
const errorBody = (status: number, extra: Record<string, unknown> = {}) => ({
  error: { status, key: 'common.errors.rateLimited', ...extra },
});

describe('invokeFunction', () => {
  it('throws ApiUnavailableError when functions are disabled and never calls the gateway', async () => {
    const fake = createFakeSupabase({ env: { functionsEnabled: false } });
    await expect(
      invokeFunction(fake.deps, 'invitation-email', body, invitationEmailResponseSchema),
    ).rejects.toBeInstanceOf(ApiUnavailableError);
    expect(fake.calls).toHaveLength(0);
  });

  it('sends the body and parses the success response with the schema', async () => {
    const fake = createFakeSupabase({
      functions: { 'invitation-email': () => ({ queued: true }) },
    });
    const result = await invokeFunction(
      fake.deps,
      'invitation-email',
      body,
      invitationEmailResponseSchema,
    );
    expect(result).toEqual({ queued: true });
    expect(fake.calls[0]).toEqual({ kind: 'function', name: 'invitation-email', body });
  });

  it('parses the success body even when contractCheck is off', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fake = createFakeSupabase({
      env: { contractCheck: false },
      functions: { 'invitation-email': () => ({ queued: 'yes' }) },
    });
    await expect(
      invokeFunction(fake.deps, 'invitation-email', body, invitationEmailResponseSchema),
    ).rejects.toBeInstanceOf(UnknownError);
  });

  it('treats a gateway 404 without the error shape as not deployed', async () => {
    const fake = createFakeSupabase();
    await expect(invokeFunction(fake.deps, 'signup', {}, z.unknown())).rejects.toBeInstanceOf(
      ApiUnavailableError,
    );
  });

  it('maps the JSON error bodies', async () => {
    const cases: Array<[number, Record<string, unknown>, (e: unknown) => void]> = [
      [
        422,
        { field: 'emailCode', params: { count: 3 } },
        (e) => {
          expect(e).toBeInstanceOf(ValidationError);
          expect((e as ValidationError).fieldErrors).toEqual({
            emailCode: 'common.errors.rateLimited|{"count":3}',
          });
        },
      ],
      [413, {}, (e) => expect(e).toBeInstanceOf(ValidationError)],
      [415, {}, (e) => expect(e).toBeInstanceOf(ValidationError)],
      [404, {}, (e) => expect(e).toBeInstanceOf(NotFoundError)],
      [
        409,
        { params: { n: 1 } },
        (e) => {
          expect(e).toBeInstanceOf(ConflictError);
          expect((e as ConflictError).params).toEqual({ n: 1 });
        },
      ],
      [429, { retryAfterSeconds: 30 }, (e) => expect(e).toMatchObject({ retryAfterSeconds: 30 })],
      [403, {}, (e) => expect(e).toBeInstanceOf(ForbiddenError)],
      [
        500,
        { key: 'edgeErrors.errors.serverError' },
        (e) => expect(e).toMatchObject({ messageKey: 'edgeErrors.errors.serverError' }),
      ],
      [
        503,
        { key: 'edgeErrors.errors.deliveryFailed' },
        (e) => expect(e).toBeInstanceOf(ServiceError),
      ],
      [
        503,
        { key: 'edgeErrors.errors.notConfigured' },
        (e) => expect(e).toBeInstanceOf(ApiUnavailableError),
      ],
    ];
    for (const [status, extra, check] of cases) {
      const fake = createFakeSupabase({
        functions: { signup: () => functionHttpError(status, errorBody(status, extra)) },
      });
      const error = await invokeFunction(fake.deps, 'signup', {}, z.unknown()).catch(
        (e: unknown) => e,
      );
      check(error);
    }
  });

  it('treats any 5xx without the error shape as unavailable', async () => {
    const fake = createFakeSupabase({
      functions: { signup: () => functionHttpError(502, '<html>bad gateway</html>') },
    });
    await expect(invokeFunction(fake.deps, 'signup', {}, z.unknown())).rejects.toBeInstanceOf(
      ApiUnavailableError,
    );
  });

  it('maps a network failure', async () => {
    const fake = createFakeSupabase({
      functions: { signup: () => fail(new FunctionsFetchError(new TypeError('Failed to fetch'))) },
    });
    await expect(invokeFunction(fake.deps, 'signup', {}, z.unknown())).rejects.toBeInstanceOf(
      NetworkError,
    );
  });

  it('refreshes the session once on a 401 and tries again', async () => {
    let attempts = 0;
    const fake = createFakeSupabase({
      functions: {
        'invitation-email': () => {
          attempts += 1;
          return attempts === 1 ? functionHttpError(401, errorBody(401)) : { queued: true };
        },
      },
    });
    await expect(
      invokeFunction(fake.deps, 'invitation-email', body, invitationEmailResponseSchema),
    ).resolves.toEqual({
      queued: true,
    });
    expect(
      fake.calls.filter((c) => c.kind === 'auth' && c.method === 'refreshSession'),
    ).toHaveLength(1);
  });

  it('signs the user out when the second attempt is a 401 too', async () => {
    const fake = createFakeSupabase({
      functions: { 'invitation-email': () => functionHttpError(401, errorBody(401)) },
    });
    const events: string[] = [];
    const unsubscribe = subscribeSessionEvents((e) => events.push(e.type));
    const error = await invokeFunction(
      fake.deps,
      'invitation-email',
      body,
      invitationEmailResponseSchema,
    ).catch((e: unknown) => e);
    unsubscribe();
    expect(error).toBeInstanceOf(UnauthorizedError);
    expect((error as UnauthorizedError).reason).toBe('session_expired');
    expect(fake.calls.filter((c) => c.kind === 'function')).toHaveLength(2);
    expect(fake.calls.some((c) => c.kind === 'auth' && c.method === 'signOut')).toBe(true);
    expect(events).toEqual(['signed_out']);
  });

  it('rate limits carry the default 60 seconds without a hint', async () => {
    const fake = createFakeSupabase({
      functions: { signup: () => functionHttpError(429, errorBody(429)) },
    });
    const error = await invokeFunction(fake.deps, 'signup', {}, z.unknown()).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(RateLimitedError);
    expect(error).toMatchObject({ retryAfterSeconds: 60 });
  });
});
