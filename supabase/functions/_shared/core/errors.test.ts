import { describe, expect, it } from 'vitest';

import { FUNCTION_ERROR_STATUSES, functionErrorBodySchema } from '../../../contracts/functions.ts';
import { SQL_ERRORS } from '../../../errors.ts';
import {
  EdgeError,
  errorResponse,
  fromPostgrestError,
  SQL_STATUSES,
  toEdgeError,
} from './errors.ts';

describe('errors', () => {
  it('maps the same SQLSTATEs to the same statuses as the app', () => {
    expect(SQL_STATUSES).toEqual(
      Object.fromEntries(SQL_ERRORS.map((row) => [row.sqlstate, row.http])),
    );
    for (const status of Object.values(SQL_STATUSES)) {
      expect(FUNCTION_ERROR_STATUSES).toContain(status);
    }
  });

  it('keeps the SQL key, field and params', () => {
    const error = fromPostgrestError({
      code: 'PT422',
      message: 'dbCore.errors.invalidInput',
      details: '{"field":"bio","params":{"count":10,"nested":{}}}',
    });
    expect(error).toMatchObject({
      status: 422,
      key: 'dbCore.errors.invalidInput',
      field: 'bio',
      params: { count: 10 },
    });
    expect(
      fromPostgrestError({ code: 'PT422', message: 'x.y', details: '{"email":"invalid"}' }).field,
    ).toBe('email');
  });

  it('never passes on text that is not a key', () => {
    const error = fromPostgrestError({ code: '23505', message: 'duplicate key someone@x.org' });
    expect(error.key).toBe('edgeErrors.errors.invalidRequest');
    const unknown = toEdgeError({ code: '42P01', message: 'relation does not exist' });
    expect(unknown).toMatchObject({ status: 500, key: 'edgeErrors.errors.serverError' });
    expect(toEdgeError(new Error('secret')).key).toBe('edgeErrors.errors.serverError');
  });

  it('answers the contract envelope with Retry-After', async () => {
    const response = errorResponse(
      new EdgeError('edgeErrors.errors.rateLimited', 429, { retryAfterSeconds: 60 }),
      { 'x-request-id': 'r' },
    );
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('60');
    expect(response.headers.get('x-request-id')).toBe('r');
    expect(functionErrorBodySchema.parse(await response.json()).error).toEqual({
      status: 429,
      key: 'edgeErrors.errors.rateLimited',
      retryAfterSeconds: 60,
    });
  });
});
