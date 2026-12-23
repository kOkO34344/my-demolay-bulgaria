/**
 * Gmail over SMTPS (smtp.gmail.com:465, implicit TLS). Supabase Edge Functions block ports 25 and
 * 587, so this is the only SMTP port that works there. The sender is always the Gmail account.
 * Nothing here logs an address, a subject, a body, a link or the password.
 */
import {
  SmtpFailure,
  SmtpSession,
  bytes,
  dotStuff,
  type SmtpConnect,
  type SmtpReply,
} from './smtp.ts';
import type { EmailMessage, EmailProvider, SendResult } from './types.ts';

export const GMAIL_HOST = 'smtp.gmail.com';
export const GMAIL_PORT = 465;

export interface GmailConfig {
  user: string;
  /** Google shows it in groups of four; the spaces are not part of it. */
  appPassword: string;
  /** Display name of the sender. */
  fromName?: string;
}

export interface GmailDeps {
  connect: SmtpConnect;
  /** The whole session, connect to QUIT. */
  timeoutMs?: number;
  log?: (level: 'warn' | 'error', event: string, fields: Record<string, unknown>) => void;
  now?: () => Date;
  randomId?: () => string;
}

const RESERVED_HEADERS = new Set(
  'from to subject date message-id mime-version content-type content-transfer-encoding'.split(' '),
);

export function stripSpaces(value: string): string {
  return value.replace(/\s+/g, '');
}

function base64(data: Uint8Array): string {
  let binary = '';
  for (let index = 0; index < data.length; index += 8192) {
    binary += String.fromCharCode(...data.subarray(index, index + 8192));
  }
  return btoa(binary);
}

/** Base64 in 76-character lines, as MIME wants. */
function wrapBase64(text: string): string {
  const encoded = base64(bytes(text.replace(/\r?\n/g, '\r\n')));
  return encoded.replace(/.{1,76}/g, '$&\r\n').trimEnd();
}

/** RFC 2047 encoded-words (each at most 75 characters), joined by folding. */
export function encodeWords(value: string): string {
  if (/^[\x20-\x7e]*$/.test(value) && value.length <= 60) return value;
  const words: string[] = [];
  let current = '';
  for (const char of value.replace(/[\r\n]+/g, ' ')) {
    if (bytes(current + char).length > 45) {
      words.push(current);
      current = '';
    }
    current += char;
  }
  if (current) words.push(current);
  return words.map((word) => `=?UTF-8?B?${base64(bytes(word))}?=`).join('\r\n ');
}

function safeAddress(value: string): boolean {
  // Printable ASCII only, one address, nothing that could end the command or the header.
  return (
    /^[\x21-\x7e]+@[\x21-\x7e]+$/.test(value) &&
    !/[<>"',;:()[\]\\]/.test(value) &&
    value.split('@').length === 2
  );
}

export interface BuiltMessage {
  messageId: string;
  data: string;
}

export function buildMessage(
  config: GmailConfig,
  message: EmailMessage,
  now: Date,
  id: string,
): BuiltMessage {
  const domain = config.user.split('@')[1] ?? 'localhost';
  const messageId = `<${id}@${domain}>`;
  const boundary = `dm_${id.replace(/[^\w]/g, '')}`;
  const from = config.fromName
    ? `${encodeWords(config.fromName)} <${config.user}>`
    : `<${config.user}>`;
  const lines = [
    `From: ${from}`,
    `To: <${message.to}>`,
    `Subject: ${encodeWords(message.subject)}`,
    `Date: ${now.toUTCString()}`,
    `Message-ID: ${messageId}`,
    'MIME-Version: 1.0',
  ];
  for (const [name, value] of Object.entries(message.headers ?? {})) {
    if (!/^[A-Za-z][A-Za-z0-9-]*$/.test(name) || RESERVED_HEADERS.has(name.toLowerCase())) continue;
    lines.push(`${name}: ${encodeWords(value)}`);
  }
  lines.push(
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrapBase64(message.text),
    `--${boundary}`,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrapBase64(message.html),
    `--${boundary}--`,
    '',
  );
  return { messageId, data: lines.join('\r\n') };
}

const SENDER_STEPS: ReadonlySet<string> = new Set([
  'smtp_greeting',
  'smtp_ehlo',
  'smtp_auth_failed',
  'smtp_sender_rejected',
]);

/** Gmail's daily sending limit is a 550 5.4.5: permanent for the reply, but worth trying tomorrow. */
function failure(reply: SmtpReply, permanentCode: string): SmtpFailure {
  if (reply.code >= 500 && /\b5\.4\.5\b/.test(reply.text)) {
    return new SmtpFailure('transient', 'smtp_quota', 3600, true);
  }
  // A refusal before the recipient is named is about our side, for example a revoked app password.
  const ours = SENDER_STEPS.has(permanentCode);
  if (reply.code >= 400 && reply.code < 500) {
    return new SmtpFailure('transient', 'smtp_4xx', undefined, ours);
  }
  if (reply.code >= 500) return new SmtpFailure('permanent', permanentCode, undefined, ours);
  return new SmtpFailure('transient', 'smtp_protocol');
}

async function expect(session: SmtpSession, wanted: number, line: string | null, code: string) {
  const reply = line === null ? await session.reply() : await session.command(line);
  if (reply.code !== wanted) throw failure(reply, code);
  return reply;
}

async function deliver(
  session: SmtpSession,
  config: GmailConfig,
  to: string,
  built: BuiltMessage,
  log: NonNullable<GmailDeps['log']>,
): Promise<void> {
  await expect(session, 220, null, 'smtp_greeting');
  await expect(session, 250, 'EHLO localhost', 'smtp_ehlo');
  const token = base64(bytes(`\0${config.user}\0${stripSpaces(config.appPassword)}`));
  const auth = await session.command(`AUTH PLAIN ${token}`);
  if (auth.code !== 235) {
    const error = failure(auth, 'smtp_auth_failed');
    if (error.kind === 'permanent')
      log('error', 'email_provider_auth_failed', { provider: 'gmail' });
    throw error;
  }
  await expect(session, 250, `MAIL FROM:<${config.user}>`, 'smtp_sender_rejected');
  const rcpt = await session.command(`RCPT TO:<${to}>`);
  if (rcpt.code !== 250 && rcpt.code !== 251) throw failure(rcpt, 'smtp_rcpt_rejected');
  await expect(session, 354, 'DATA', 'smtp_data_rejected');
  await session.send(`${dotStuff(built.data)}\r\n.\r\n`);
  await expect(session, 250, null, 'smtp_message_rejected');
}

export function gmailEmailProvider(config: GmailConfig, deps: GmailDeps): EmailProvider {
  const log = deps.log ?? (() => {});
  return {
    async send(message): Promise<SendResult> {
      if (!safeAddress(message.to)) {
        return { ok: false, error: { class: 'permanent', code: 'invalid_recipient' } };
      }
      const built = buildMessage(
        config,
        message,
        (deps.now ?? (() => new Date()))(),
        (deps.randomId ?? (() => crypto.randomUUID()))(),
      );
      let session: SmtpSession | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let over = false;
      const run = (async () => {
        const socket = await deps.connect(GMAIL_HOST, GMAIL_PORT);
        session = new SmtpSession(socket);
        if (over) session.close();
        await deliver(session, config, message.to, built, log);
        // The message is accepted; a failing goodbye changes nothing.
        await session.command('QUIT').catch(() => undefined);
      })();
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new SmtpFailure('transient', 'timeout')),
          deps.timeoutMs ?? 10000,
        );
      });
      try {
        await Promise.race([run, timeout]);
        return { ok: true, providerId: built.messageId };
      } catch (error) {
        run.catch(() => undefined);
        const known =
          error instanceof SmtpFailure ? error : new SmtpFailure('transient', 'network');
        // Without a connection Gmail has not seen the message, so nothing can be wrong with it.
        const senderFault = known.senderFault || session === undefined;
        log('warn', 'email_send_failed', {
          provider: 'gmail',
          class: known.kind,
          code: known.code,
        });
        return {
          ok: false,
          error: {
            class: known.kind,
            code: known.code,
            ...(known.retryAfterSeconds !== undefined && {
              retryAfterSeconds: known.retryAfterSeconds,
            }),
            ...(senderFault && { senderFault: true }),
          },
        };
      } finally {
        over = true;
        clearTimeout(timer);
        session?.close();
      }
    },
  };
}
