/** The development SMS provider: stores the message instead of sending it. */
import { normalizeRecipient } from './recipient.ts';
import type { SinkStore, SmsProvider } from './types.ts';

export function sinkSmsProvider(store: SinkStore): SmsProvider {
  return {
    async send(message) {
      try {
        const { id } = await store.put({
          channel: 'sms',
          to: normalizeRecipient(message.to),
          subject: null,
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
