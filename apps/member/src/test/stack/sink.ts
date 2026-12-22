/// <reference types="node" />
/**
 * The message sink of a local full stack, read through the `dev-sink` function with the fake local
 * token of `supabase/functions/.env.example`. The auth hooks send every mail and SMS there.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { repoRoot, stackEnv } from './env';

export interface SinkMessage {
  id: number;
  createdAt: string;
  channel: 'email' | 'sms';
  to: string;
  subject: string | null;
  text: string;
}

export function sinkToken(): string {
  const file = path.join(repoRoot, 'supabase/functions/.env.example');
  const match = /^SINK_VIEW_TOKEN=(.+)$/m.exec(readFileSync(file, 'utf8'));
  if (!match?.[1]) throw new Error(`no SINK_VIEW_TOKEN in ${file}`);
  return match[1].trim();
}

/** Newest first. `to` is an email address or a phone number (with or without `+`). */
export async function sinkMessages(
  query: { to?: string; limit?: number } = {},
): Promise<SinkMessage[]> {
  const env = stackEnv();
  const url = new URL(`${env.SUPABASE_URL}/functions/v1/dev-sink`);
  if (query.to) url.searchParams.set('to', query.to);
  url.searchParams.set('limit', String(query.limit ?? 50));
  const response = await fetch(url, {
    headers: { 'x-dm-sink-token': sinkToken(), apikey: env.SUPABASE_ANON_KEY },
  });
  if (!response.ok) throw new Error(`dev-sink: HTTP ${response.status}`);
  return ((await response.json()) as { items: SinkMessage[] }).items;
}

const CODE = /(?<!\d)\d{6}(?!\d)/;

/**
 * The newest six-digit code sent to `to`, waiting until one has arrived. Invitation mails are
 * skipped: their link carries digits that are not a code.
 */
export async function codesFor(to: string, { after = 0, timeoutMs = 10_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = (await sinkMessages({ to, limit: 20 }))
      .filter((message) => message.id > after && !message.text.includes('/invite/'))
      .map((message) => CODE.exec(message.text)?.[0])
      .find((code) => code !== undefined);
    if (found) return found;
    if (Date.now() > deadline) throw new Error('dev-sink: no code arrived');
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

let phones = 0;

/**
 * A number no fixture has and GoTrue has no test code for, so its SMS goes through the send hook to
 * the sink. Unique per process and, by the time of day, between runs.
 */
export function nextSmsPhone(): string {
  phones += 1;
  const seed = (Date.now() % 10_000) * 10 + (phones % 10);
  return `+3590003${String(seed).padStart(5, '0')}`;
}
