import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { RAISE_HELPERS, SQL_ERRORS, fieldErrors, mapSqlError } from './errors';

const migration = readFileSync(
  path.join(import.meta.dirname, 'migrations', '20260101000020_errors_clock_helpers.sql'),
  'utf8',
);

describe('SQLSTATE to typed error table', () => {
  it('lists exactly the raise_* helpers the migration defines', () => {
    const defined = [...migration.matchAll(/create function internal\.(raise_[a-z_]+)\(/g)].map(
      (m) => m[1],
    );
    expect([...RAISE_HELPERS].sort()).toEqual([...defined].sort());
  });

  it('uses the SQLSTATE each helper raises', () => {
    for (const row of SQL_ERRORS.filter((r) => r.helper)) {
      const body = new RegExp(
        `create function internal\\.${row.helper}\\([\\s\\S]*?end \\$\\$;`,
      ).exec(migration)?.[0];
      expect(body, row.helper).toContain(`errcode = '${row.sqlstate}'`);
    }
  });

  it('maps PTxxx codes to the HTTP status in their name', () => {
    for (const row of SQL_ERRORS.filter((r) => r.sqlstate.startsWith('PT'))) {
      expect(row.http).toBe(Number(row.sqlstate.slice(2)));
    }
  });

  it('turns every code into the typed error the table names', () => {
    const names: Record<string, string> = {
      PT401: 'UnauthorizedError',
      PT403: 'ForbiddenError',
      PT404: 'NotFoundError',
      PT409: 'ConflictError',
      PT422: 'ValidationError',
      '23505': 'ConflictError',
      '23514': 'ValidationError',
    };
    for (const row of SQL_ERRORS) {
      expect(row.appError).toBe(names[row.sqlstate]);
      expect(mapSqlError({ code: row.sqlstate })?.name).toBe(row.appError);
    }
    expect(mapSqlError({ code: '42P01' })).toBeNull();
  });

  it('carries the reason of a 403 and the i18n key of a conflict', () => {
    const forbidden = mapSqlError({ code: 'PT403', hint: 'self_action' });
    expect(forbidden).toMatchObject({ reason: 'self_action' });
    const conflict = mapSqlError({ code: 'PT409', message: 'dbCore.errors.lastAdmin' });
    expect(conflict).toMatchObject({ reasonKey: 'dbCore.errors.lastAdmin' });
  });

  it('passes the scalar detail of a conflict on as params (the time a placeholder was filled in)', () => {
    const filled = mapSqlError({
      code: 'PT409',
      message: 'eventsOpenDb.errors.alreadyFilled',
      details: '{"filledAt":"2027-01-05T10:00:00.000Z","nested":{"x":1}}',
    });
    expect(filled).toMatchObject({
      reasonKey: 'eventsOpenDb.errors.alreadyFilled',
      params: { filledAt: '2027-01-05T10:00:00.000Z' },
    });
    const none = mapSqlError({
      code: 'PT409',
      message: 'dbCore.errors.lastAdmin',
      details: 'not json',
    });
    expect(none).toMatchObject({ params: undefined });
  });

  it('keeps account_inactive, and downgrades only unknown reasons', () => {
    expect(mapSqlError({ code: 'PT403', hint: 'account_inactive' })).toMatchObject({
      reason: 'account_inactive',
      messageKey: 'common.errors.accountInactive',
    });
    expect(mapSqlError({ code: 'PT403', hint: 'something_else' })).toMatchObject({
      reason: 'permission_denied',
    });
  });

  it('never passes raw SQL text on as a message key', () => {
    const conflict = mapSqlError({
      code: '23505',
      message: 'duplicate key value violates unique constraint "x.members_pkey"',
    });
    expect(conflict).toMatchObject({ reasonKey: 'common.errors.conflict' });
    const check = mapSqlError({
      code: '23514',
      message: 'new row for relation "members" violates check constraint "members_x_check"',
    });
    expect(check).toMatchObject({ formErrorKey: undefined, fieldErrors: {} });
  });
});

describe('fieldErrors (M4a decision 11)', () => {
  // Bodies as PostgREST returns them (recorded on a local stack in M4a.0, V11).
  it('keeps i18n key values and turns known markers into validation keys', () => {
    expect(
      fieldErrors(
        '{"translations.en.title": "messages.validation.titleInOneLanguage"}',
        'messages.validation.titleInOneLanguage',
      ),
    ).toEqual({ 'translations.en.title': 'messages.validation.titleInOneLanguage' });
    expect(fieldErrors('{"firstNameEn": "required"}', 'validation.required')).toEqual({
      firstNameEn: 'validation.required',
    });
    expect(fieldErrors('{"chapterId": "invalid"}', 'dbCore.errors.invalidInput')).toEqual({
      chapterId: 'validation.invalid',
    });
  });

  it('uses the error key for markers without a key of their own', () => {
    expect(fieldErrors('{"nope": "notEditable"}', 'dbCore.errors.invalidInput')).toEqual({
      nope: 'dbCore.errors.invalidInput',
    });
    expect(fieldErrors('{"toString": "constructor"}', 'dbCore.errors.invalidInput')).toEqual({
      toString: 'dbCore.errors.invalidInput',
    });
  });

  it('turns params objects into the vmsg format', () => {
    expect(fieldErrors('{"bio": {"count": 1000}}', 'validation.tooLong')).toEqual({
      bio: 'validation.tooLong|{"count":1000}',
    });
    expect(fieldErrors('{"reason": {"count": 5}}', 'validation.tooShort')).toEqual({
      reason: 'validation.tooShort|{"count":5}',
    });
  });

  it('reads {"field": "x"} as the field the whole error belongs to', () => {
    expect(fieldErrors('{"field": "prefs"}', 'comms.errors.invalidPreferences')).toEqual({
      prefs: 'comms.errors.invalidPreferences',
    });
    expect(fieldErrors('{"field": "required"}', 'validation.required')).toEqual({
      field: 'validation.required',
    });
  });

  it('reads a dotted single field name as a field, not as an i18n key', () => {
    expect(fieldErrors('{"field": "categories.events"}', 'dbCore.errors.invalidInput')).toEqual({
      'categories.events': 'dbCore.errors.invalidInput',
    });
  });

  it('falls back safely on empty, malformed or non-key input', () => {
    expect(fieldErrors('', 'validation.required')).toEqual({});
    expect(fieldErrors(null)).toEqual({});
    expect(fieldErrors('{}', 'helpdeskDb.errors.tooManyOpen')).toEqual({});
    expect(fieldErrors('not json', 'x.y')).toEqual({});
    expect(fieldErrors('["a"]', 'x.y')).toEqual({});
    expect(fieldErrors('{"a": ["x"], "b": {"c": {"d": 1}}}', 'dbCore.errors.invalidInput')).toEqual(
      { a: 'dbCore.errors.invalidInput', b: 'dbCore.errors.invalidInput' },
    );
    expect(fieldErrors('{"a": "invalid"}', 'raw text from postgres')).toEqual({
      a: 'validation.invalid',
    });
    expect(fieldErrors('{"a": "notEditable"}', null)).toEqual({ a: 'validation.invalid' });
  });

  it('gives a PT422 a ValidationError with keys only', () => {
    const error = mapSqlError({
      code: 'PT422',
      message: 'validation.tooLong',
      details: '{"bio": {"count": 1000}}',
    });
    expect(error).toMatchObject({
      formErrorKey: 'validation.tooLong',
      fieldErrors: { bio: 'validation.tooLong|{"count":1000}' },
    });
  });
});
