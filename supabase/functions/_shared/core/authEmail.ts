/**
 * Which emails a GoTrue `send_email` hook payload asks for. An email change with double confirmation
 * is one call with two codes: `token` for the current address, `token_new` for the new one.
 */
export type AuthEmailTemplate =
  | 'auth.recovery'
  | 'auth.emailChange.current'
  | 'auth.emailChange.new'
  | 'auth.reauthentication'
  // The defensive message for `signup` and `invite`, which should never fire.
  | 'signup.code';

export interface AuthEmailPayload {
  user: { email?: string | undefined; new_email?: string | undefined };
  email_data: { email_action_type: string; token: string; token_new?: string | undefined };
}

export interface AuthEmailMessage {
  template: AuthEmailTemplate;
  to: string;
  code: string;
}

const SINGLE: Readonly<Record<string, AuthEmailTemplate>> = {
  recovery: 'auth.recovery',
  reauthentication: 'auth.reauthentication',
  signup: 'signup.code',
  invite: 'signup.code',
};

function message(
  template: AuthEmailTemplate,
  to: string | undefined,
  code: string | undefined,
): AuthEmailMessage | null {
  return to && code ? { template, to, code } : null;
}

function all(messages: (AuthEmailMessage | null)[]): AuthEmailMessage[] | null {
  return messages.every((m) => m !== null) ? messages : null;
}

/**
 * A one-time sign-in code. The app has no such sign-in, yet anyone can ask GoTrue for one for a known
 * address, so it is neither sent nor counted.
 */
export const isUnusedCode = (type: string): boolean => type === 'magiclink';

/**
 * The messages to send: none for a notification GoTrue only reports, `null` when the payload cannot
 * be turned into a message (an unknown type, or an address or code is missing).
 */
export function authEmailMessages(payload: AuthEmailPayload): AuthEmailMessage[] | null {
  const { user, email_data: data } = payload;
  const type = data.email_action_type;
  if (type === 'email_change') {
    // Without double confirmation there is one code, and it goes to the new address.
    if (!data.token_new) {
      return all([message('auth.emailChange.new', user.new_email, data.token)]);
    }
    const toNew = message('auth.emailChange.new', user.new_email, data.token_new);
    // A user without an address yet has nothing to confirm from.
    if (!user.email) return all([toNew]);
    return all([message('auth.emailChange.current', user.email, data.token), toNew]);
  }
  if (type.endsWith('_notification')) return [];
  const template = Object.hasOwn(SINGLE, type) ? SINGLE[type] : undefined;
  return template ? all([message(template, user.email, data.token)]) : null;
}
