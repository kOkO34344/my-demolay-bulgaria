/// <reference types="node" />
/** The local mail catcher (Mailpit): wait for a message, read the 6-digit code, clear the box. */
import { stackEnv } from './env';

export interface MailSummary {
  ID: string;
  Subject: string;
  To: { Address: string }[];
}

export interface Mail extends MailSummary {
  Text: string;
  HTML: string;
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

export function createMailbox(baseUrl: () => string = () => stackEnv().MAIL_URL) {
  const get = async <T>(path: string): Promise<T> => {
    const response = await fetch(`${baseUrl()}${path}`);
    if (!response.ok) throw new Error(`mail catcher ${path}: HTTP ${response.status}`);
    return (await response.json()) as T;
  };
  const list = async (to: string): Promise<MailSummary[]> => {
    const body = await get<{ messages?: MailSummary[] }>(
      `/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`,
    );
    return body.messages ?? [];
  };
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
        const hits = (await list(to)).filter(
          (m) => (!subjectIncludes || m.Subject.includes(subjectIncludes)) && !ignore?.has(m.ID),
        );
        const first = hits[0]; // Mailpit lists the newest first.
        if (first) return get<Mail>(`/api/v1/message/${first.ID}`);
        if (Date.now() > deadline) throw new Error(`no mail to ${to} within ${timeoutMs} ms`);
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    },
    codeIn,
    async clear(): Promise<void> {
      const response = await fetch(`${baseUrl()}/api/v1/messages`, { method: 'DELETE' });
      if (!response.ok) throw new Error(`mail catcher clear: HTTP ${response.status}`);
    },
  };
}

export const mailbox = createMailbox();
