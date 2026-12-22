/**
 * Twilio over REST. Twilio's message API has no idempotency support: the `Idempotency-Key` header is
 * sent for tracing and is ignored, so only the caller's lease or cooldown prevents a second text.
 * Another SMS provider is one more file like this one.
 */
import { postJsonResult, type HttpDeps } from './http.ts';
import { normalizeRecipient } from './recipient.ts';
import type { SmsProvider } from './types.ts';

export function twilioUrl(accountSid: string): string {
  return `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`;
}

export function twilioSmsProvider(
  config: { accountSid: string; authToken: string; from: string },
  deps: HttpDeps,
): SmsProvider {
  return {
    send(message) {
      return postJsonResult(
        deps,
        twilioUrl(config.accountSid),
        {
          method: 'POST',
          headers: {
            Authorization: `Basic ${btoa(`${config.accountSid}:${config.authToken}`)}`,
            'Content-Type': 'application/x-www-form-urlencoded',
            'Idempotency-Key': message.idempotencyKey,
          },
          body: new URLSearchParams({
            To: `+${normalizeRecipient(message.to)}`,
            From: config.from,
            Body: message.text,
          }).toString(),
        },
        (body) => ({
          id: body.sid,
          code: typeof body.code === 'number' ? `twilio_${body.code}` : undefined,
        }),
      );
    },
  };
}
