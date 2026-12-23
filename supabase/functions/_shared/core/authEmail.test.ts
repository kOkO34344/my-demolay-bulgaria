import { describe, expect, it } from 'vitest';

import { authEmailMessages, isUnusedCode, type AuthEmailPayload } from './authEmail.ts';

const payload = (
  type: string,
  data: Partial<AuthEmailPayload['email_data']> = {},
  user: AuthEmailPayload['user'] = { email: 'a@example.org', new_email: 'b@example.org' },
): AuthEmailPayload => ({
  user,
  email_data: { email_action_type: type, token: '111111', token_new: '', ...data },
});

describe('authEmailMessages', () => {
  it('sends a recovery and a reauthentication code to the address of the account', () => {
    for (const [type, template] of [
      ['recovery', 'auth.recovery'],
      ['reauthentication', 'auth.reauthentication'],
    ] as const) {
      expect(authEmailMessages(payload(type))).toEqual([
        { template, to: 'a@example.org', code: '111111' },
      ]);
    }
  });

  it('gives each address of an email change its own code, never swapped', () => {
    expect(authEmailMessages(payload('email_change', { token_new: '222222' }))).toEqual([
      { template: 'auth.emailChange.current', to: 'a@example.org', code: '111111' },
      { template: 'auth.emailChange.new', to: 'b@example.org', code: '222222' },
    ]);
  });

  it('sends the one code of a single confirmation to the new address', () => {
    expect(authEmailMessages(payload('email_change'))).toEqual([
      { template: 'auth.emailChange.new', to: 'b@example.org', code: '111111' },
    ]);
    expect(
      authEmailMessages(
        payload('email_change', { token_new: '222222' }, { new_email: 'b@example.org' }),
      ),
    ).toEqual([{ template: 'auth.emailChange.new', to: 'b@example.org', code: '222222' }]);
  });

  it('treats only a one-time sign-in code as unused', () => {
    expect(isUnusedCode('magiclink')).toBe(true);
    for (const type of ['signup', 'invite', 'recovery', 'email_change', 'reauthentication']) {
      expect(isUnusedCode(type)).toBe(false);
    }
  });

  it('has a defensive message for signup and invite', () => {
    for (const type of ['signup', 'invite']) {
      expect(authEmailMessages(payload(type))?.[0]?.template).toBe('signup.code');
    }
  });

  it('sends nothing for a notification and refuses what it cannot map', () => {
    expect(authEmailMessages(payload('password_changed_notification'))).toEqual([]);
    expect(authEmailMessages(payload('something_new'))).toBeNull();
    expect(authEmailMessages(payload('toString'))).toBeNull();
    expect(authEmailMessages(payload('recovery', { token: '' }))).toBeNull();
    expect(authEmailMessages(payload('recovery', {}, {}))).toBeNull();
    expect(
      authEmailMessages(payload('email_change', { token_new: '2' }, { email: 'a@example.org' })),
    ).toBeNull();
  });
});
