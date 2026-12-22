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
