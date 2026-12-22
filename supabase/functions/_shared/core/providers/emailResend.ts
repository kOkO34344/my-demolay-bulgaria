/** Resend over REST. The `Idempotency-Key` makes a retry within Resend's window send once. */
import { postJsonResult, type HttpDeps } from './http.ts';
import type { EmailProvider } from './types.ts';

export const RESEND_URL = 'https://api.resend.com/emails';

export function resendEmailProvider(
  config: { apiKey: string; from: string },
  deps: HttpDeps,
): EmailProvider {
  return {
    send(message) {
      return postJsonResult(
        deps,
        RESEND_URL,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${config.apiKey}`,
            'Content-Type': 'application/json',
            'Idempotency-Key': message.idempotencyKey,
          },
          body: JSON.stringify({
            from: config.from,
            to: [message.to],
            subject: message.subject,
            html: message.html,
            text: message.text,
            ...(message.headers && { headers: message.headers }),
          }),
        },
        (body) => ({ id: body.id, code: body.name }),
      );
    },
  };
}
