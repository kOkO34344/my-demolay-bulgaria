/**
 * A minimal SMTP client over an injected connection (implicit TLS, port 465). It speaks only what
 * Gmail needs: EHLO, AUTH PLAIN, MAIL FROM, RCPT TO, DATA, QUIT. It never logs; a failure is a short
 * code and a class, never text the server sent.
 */

/** A connected, already encrypted socket. `read` gives `null` at the end of the stream. */
export interface SmtpSocket {
  read(): Promise<Uint8Array | null>;
  write(data: Uint8Array): Promise<void>;
  close(): void;
}

export type SmtpConnect = (host: string, port: number) => Promise<SmtpSocket>;

export interface SmtpReply {
  code: number;
  text: string;
}

/** Stops the session; carries the result the caller reports. */
export class SmtpFailure extends Error {
  readonly kind: 'transient' | 'permanent';
  readonly code: string;
  readonly retryAfterSeconds: number | undefined;

  readonly senderFault: boolean;

  constructor(
    kind: 'transient' | 'permanent',
    code: string,
    retryAfterSeconds?: number,
    senderFault = false,
  ) {
    super(code);
    this.kind = kind;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
    this.senderFault = senderFault;
    this.name = 'SmtpFailure';
  }
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const MAX_REPLY_BYTES = 16 * 1024;

export function bytes(text: string): Uint8Array {
  return encoder.encode(text);
}

export class SmtpSession {
  private buffer = '';
  private readonly socket: SmtpSocket;

  constructor(socket: SmtpSocket) {
    this.socket = socket;
  }

  /** Reads one complete (possibly multi-line) reply. */
  async reply(): Promise<SmtpReply> {
    const lines: string[] = [];
    for (;;) {
      let end = this.buffer.indexOf('\r\n');
      while (end === -1) {
        const chunk = await this.socket.read();
        if (chunk === null) throw new SmtpFailure('transient', 'network');
        this.buffer += decoder.decode(chunk, { stream: true });
        if (this.buffer.length > MAX_REPLY_BYTES)
          throw new SmtpFailure('transient', 'smtp_protocol');
        end = this.buffer.indexOf('\r\n');
      }
      const line = this.buffer.slice(0, end);
      this.buffer = this.buffer.slice(end + 2);
      const match = /^(\d{3})([ -])(.*)$/.exec(line);
      if (!match) throw new SmtpFailure('transient', 'smtp_protocol');
      lines.push(match[3] ?? '');
      if (match[2] === ' ') return { code: Number(match[1]), text: lines.join('\n') };
    }
  }

  async send(data: string | Uint8Array): Promise<void> {
    await this.socket.write(typeof data === 'string' ? bytes(data) : data);
  }

  async command(line: string): Promise<SmtpReply> {
    await this.send(`${line}\r\n`);
    return this.reply();
  }

  close(): void {
    try {
      this.socket.close();
    } catch {
      // Already closed.
    }
  }
}

/** Doubles a dot at the start of any line, so the body cannot end the DATA phase early. */
export function dotStuff(message: string): string {
  return message.replace(/(^|\r\n)\./g, '$1..');
}
