/** The provider interfaces. A provider never throws for a delivery failure; it reports it. */
export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** The same key on a retry, so a provider that supports it sends once. */
  idempotencyKey: string;
  headers?: Record<string, string>;
}

export interface SmsMessage {
  to: string;
  text: string;
  idempotencyKey: string;
}

export interface SendError {
  /** `transient` is worth a retry; `permanent` is not. */
  class: 'transient' | 'permanent';
  /** A short code, never an address or a message body. */
  code: string;
  retryAfterSeconds?: number;
  /**
   * The sending side failed (no connection, credentials, sender address, quota, rate limit). It says
   * nothing about the message or its recipient, so the message must be kept for later.
   */
  senderFault?: boolean;
}

export type SendResult = { ok: true; providerId?: string } | { ok: false; error: SendError };
export type EmailResult = SendResult;

export interface EmailProvider {
  send(message: EmailMessage): Promise<EmailResult>;
}

export interface SmsProvider {
  send(message: SmsMessage): Promise<SendResult>;
}

export interface SinkEntry {
  channel: 'email' | 'sms';
  to: string;
  subject: string | null;
  text: string;
  meta: Record<string, unknown>;
}

export interface SinkItem extends SinkEntry {
  id: number;
  createdAt: string;
}

export interface SinkQuery {
  /** Already normalised (`normalizeRecipient`). */
  to?: string | undefined;
  since?: string | undefined;
  limit: number;
}

export interface SinkStore {
  put(entry: SinkEntry): Promise<{ id: number }>;
  /** Newest first. */
  list(query: SinkQuery): Promise<SinkItem[]>;
}

export type Fetch = (input: string, init: RequestInit) => Promise<Response>;
