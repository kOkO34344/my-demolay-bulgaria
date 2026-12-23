import { db } from '@/data/store';
import type { ID } from '@/domain';
import { clock } from '@/lib/clock';
import { createId } from '@/lib/ids';

/**
 * The mock outbox: emails that the real system would send through the outbox worker. Nothing is
 * sent; the rows only let a demo and the tests see that a mail was queued. A row holds a key and
 * the first name, never an address or a birth date.
 */
export function queueMail(input: {
  userId: ID | null;
  recipientDomain?: string | null;
  key: string;
  language: 'bg' | 'en' | 'both';
  params?: Record<string, string>;
}): void {
  db.upsert('mailOutbox', {
    id: createId('mail'),
    userId: input.userId,
    recipientDomain: input.recipientDomain ?? null,
    key: input.key,
    mode: 'immediate',
    language: input.language,
    params: input.params ?? {},
    createdAt: clock.nowIso(),
  });
}
