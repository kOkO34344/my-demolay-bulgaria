import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { RAISE_HELPERS, SQL_ERRORS, mapSqlError } from './errors';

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
});
