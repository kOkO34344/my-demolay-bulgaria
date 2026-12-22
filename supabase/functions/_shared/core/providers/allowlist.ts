/**
 * Staging is public and its signup function anonymous, so a real provider there only ever reaches
 * the testers in `STAGING_MAIL_ALLOWLIST`; every other message goes to the sink (decision 31).
 * An empty list means nobody.
 */
import { normalizeRecipient } from './recipient.ts';
import type { EmailProvider, SmsProvider } from './types.ts';

interface Sender<M> {
  send: (message: M) => ReturnType<EmailProvider['send']>;
}

function guard<M extends { to: string }>(
  list: readonly string[],
  real: Sender<M>,
  sink: Sender<M>,
): Sender<M> {
  const allowed = new Set(list.map(normalizeRecipient).filter(Boolean));
  return {
    send: (message) => (allowed.has(normalizeRecipient(message.to)) ? real : sink).send(message),
  };
}

export function allowlistedEmail(
  list: readonly string[],
  real: EmailProvider,
  sink: EmailProvider,
): EmailProvider {
  return guard(list, real, sink);
}

export function allowlistedSms(
  list: readonly string[],
  real: SmsProvider,
  sink: SmsProvider,
): SmsProvider {
  return guard(list, real, sink);
}
