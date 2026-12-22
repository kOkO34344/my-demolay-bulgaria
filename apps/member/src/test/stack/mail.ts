/// <reference types="node" />
/**
 * The mail a local stack "sends": wait for a message, read the 6-digit code, clear the box. GoTrue
 * hands its mail to the `send_email` hook, which stores it in the sink (`dev-sink`), not Mailpit.
 */
import { sinkMessages, type SinkMessage } from './sink';

export interface MailSummary {
  ID: string;
  Subject: string;
  To: { Address: string }[];
}

export interface Mail extends MailSummary {
  Text: string;
}

/** The first group of exactly six digits in a message (text or subject). */
export function codeIn(mail: { Text?: string; Subject?: string }): string {
  const match = /(?<![0-9])([0-9]{6})(?![0-9])/.exec(`${mail.Text ?? ''}\n${mail.Subject ?? ''}`);
  if (!match?.[1]) throw new Error('no 6-digit code in the message');
  return match[1];
}

export interface WaitOptions {
  to: string;
  subjectIncludes?: string;
  timeoutMs?: number;
  /** Ignore messages the box already held (by id) before the action under test. */
  ignore?: ReadonlySet<string>;
}

const toMail = (item: SinkMessage): Mail => ({
  ID: String(item.id),
  Subject: item.subject ?? '',
  To: [{ Address: item.to }],
  Text: item.text,
});

export function createMailbox(read: typeof sinkMessages = sinkMessages) {
  // The sink cannot be emptied from outside, so `clear` hides everything up to the newest id.
  let cleared = 0;
  const list = async (to: string): Promise<Mail[]> =>
    (await read({ to }))
      .filter((item) => item.channel === 'email' && item.id > cleared)
      .map(toMail);
  return {
    list,
    /** Polls until a matching message exists (never a fixed sleep); the newest match wins. */
    async waitForMail({
      to,
      subjectIncludes,
      timeoutMs = 15_000,
      ignore,
    }: WaitOptions): Promise<Mail> {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const first = (await list(to)).find(
          (m) => (!subjectIncludes || m.Subject.includes(subjectIncludes)) && !ignore?.has(m.ID),
        );
        if (first) return first;
        if (Date.now() > deadline) throw new Error(`no mail to ${to} within ${timeoutMs} ms`);
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    },
    codeIn,
    async clear(): Promise<void> {
      const [newest] = await read({ limit: 1 });
      cleared = newest?.id ?? cleared;
    },
  };
}

export const mailbox = createMailbox();
