/**
 * The SMS provider while no SMS provider exists (`SMS_PROVIDER=none`, DECISIONS 2026-12-23). The app
 * asks for no text while the phone_verification switch is off, so this is reached only by a text
 * GoTrue asks the hook for; it reports a permanent failure and sends nothing.
 */
import type { SmsProvider } from './types.ts';

export function noSmsProvider(): SmsProvider {
  return {
    send() {
      return Promise.resolve({
        ok: false as const,
        error: { class: 'permanent' as const, code: 'sms_not_configured' },
      });
    },
  };
}
