import { describe, expect, it } from 'vitest';

import {
  createLoginSchema,
  createPasswordResetRequestSchema,
  createPasswordResetSchema,
  loginSchema,
} from './schemas';

const issues = (result: { success: boolean; error?: { issues: Array<{ message: string }> } }) =>
  result.error?.issues.map((i) => i.message) ?? [];

describe('identifier schemas', () => {
  const login = { username: 'martin', password: 'pw', remember: false };

  it('the default login schema keeps accepting a username', () => {
    expect(loginSchema.safeParse(login).success).toBe(true);
    expect(createLoginSchema('username').safeParse(login).success).toBe(true);
  });

  it('the email login schema needs an @ and trims the value', () => {
    const schema = createLoginSchema('email');
    expect(issues(schema.safeParse(login))).toEqual(['authSupabase.errors.emailRequired']);
    expect(schema.safeParse({ ...login, username: ' martin@example.org ' })).toMatchObject({
      success: true,
      data: { username: 'martin@example.org' },
    });
    expect(issues(schema.safeParse({ ...login, username: '  ' }))).toEqual(['validation.required']);
  });

  it('the reset request and reset schemas follow the same rule', () => {
    expect(
      createPasswordResetRequestSchema('username').safeParse({ identifier: 'x' }).success,
    ).toBe(true);
    expect(createPasswordResetRequestSchema('email').safeParse({ identifier: 'x' }).success).toBe(
      false,
    );
    const reset = {
      identifier: 'martin@example.org',
      code: '123456',
      newPassword: 'New!Pass2026',
      confirmPassword: 'New!Pass2026',
    };
    expect(createPasswordResetSchema('email').safeParse(reset).success).toBe(true);
    expect(
      createPasswordResetSchema('email').safeParse({ ...reset, identifier: 'x' }).success,
    ).toBe(false);
  });
});
