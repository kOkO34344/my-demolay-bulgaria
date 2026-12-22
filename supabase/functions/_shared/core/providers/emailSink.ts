/** The development email provider: stores the message instead of sending it. */
import { normalizeRecipient } from './recipient.ts';
import type { EmailProvider, SinkStore } from './types.ts';

export function sinkEmailProvider(store: SinkStore): EmailProvider {
  return {
    async send(message) {
      try {
        const { id } = await store.put({
          channel: 'email',
          to: normalizeRecipient(message.to),
          subject: message.subject,
          text: message.text,
          meta: { idempotencyKey: message.idempotencyKey },
        });
        return { ok: true, providerId: `sink:${id}` };
      } catch {
        return { ok: false, error: { class: 'transient', code: 'sink_unavailable' } };
      }
    },
  };
}
