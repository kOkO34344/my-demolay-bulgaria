import { createHash } from 'node:crypto';

import type { BrowserContext, Route } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import pg from 'pg';

import { invitationEmailRequestSchema } from '../../../../../supabase/contracts/functions';

import { stackEnv } from '../../../src/test/stack/env';

/**
 * Test-side stand-in for the `invitation-email` edge function (M4b implements the real one and
 * deletes this). It does the checks the contract demands, in this order, and then records what
 * would have been mailed instead of sending it:
 *
 *  1. the strict request schema (so a body with a `link` field is refused with 422);
 *  2. the caller is authenticated (the forwarded bearer token);
 *  3. the invitation is loaded with the service client and the caller is its inviter or holds the
 *     invitation permission over its chapter (checked with the caller's own token through
 *     `invitation_list`);
 *  4. `sha256(token)` equals the stored `token_hash`, the invitation is pending and unexpired;
 *  5. the link is built here from a test origin, never taken from the request;
 *  6. the message goes to the invitation's own address only.
 *
 * Refusals are 403 or 404 with the contract's error body. Nothing is mailed.
 */

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers':
    'authorization, x-client-info, apikey, content-type, x-request-id, x-supabase-api-version',
  'access-control-allow-methods': 'POST, GET, OPTIONS',
  'access-control-max-age': '600',
};

/** The allow-listed origin of the fake (the real function reads `APP_ORIGINS`). */
export const TEST_APP_ORIGIN = 'https://app.test.invalid';

export interface MailedInvitation {
  invitationId: string;
  /** The link the function built; the address it would go to. */
  link: string;
  to: string;
}

export interface InvitationEmailFake {
  /** What would have been mailed, oldest first. */
  mailed(): MailedInvitation[];
  /** Handles one request like the function (for tests without a browser). */
  handle(
    authorization: string | undefined,
    body: unknown,
  ): Promise<{ status: number; body: unknown }>;
}

function refusal(status: 401 | 403 | 404 | 422, key: string) {
  return { status, body: { error: { status, key } } };
}

/**
 * The invitation row, read as the database owner: the service role has no grant on `invitations`
 * (`token_hash` is never granted), so the real function would read it through a definer RPC of its
 * own; the fake reads it straight from the local database (never a remote one: `stackEnv` refuses
 * a non-local URL).
 */
async function readInvitation(invitationId: string) {
  const client = new pg.Client({ connectionString: stackEnv().DATABASE_URL });
  await client.connect();
  try {
    const result = await client.query<{
      email: string;
      token_hash_hex: string;
      status: string;
      expires_at: Date;
      invited_by: string;
    }>(
      `select email::text, encode(token_hash, 'hex') as token_hash_hex, status, expires_at, invited_by
         from public.invitations where id = $1`,
      [invitationId],
    );
    return result.rows[0] ?? null;
  } finally {
    await client.end();
  }
}

function parseJson(raw: string | null): unknown {
  try {
    return JSON.parse(raw ?? 'null') as unknown;
  } catch {
    return null;
  }
}

export function createInvitationEmailFake(): InvitationEmailFake {
  const sent: MailedInvitation[] = [];

  async function handle(authorization: string | undefined, body: unknown) {
    const request = invitationEmailRequestSchema.safeParse(body);
    if (!request.success) return refusal(422, 'dbCore.errors.invalidInput');
    if (!authorization) return refusal(401, 'common.errors.sessionExpired');

    const env = stackEnv();
    const caller = createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const who = await caller.auth.getUser();
    if (who.error || !who.data.user) return refusal(401, 'common.errors.sessionExpired');

    const { invitationId, token } = request.data;
    const row = await readInvitation(invitationId);
    if (!row) return refusal(404, 'dbCore.errors.notFound');

    // The inviter, or anyone who sees this invitation in their own list (permission over its chapter).
    let allowed = row.invited_by === who.data.user.id;
    if (!allowed) {
      const list = await caller.rpc('invitation_list', { p_query: { limit: 100, offset: 0 } });
      const items = (list.data as { items?: Array<{ id: string }> } | null)?.items ?? [];
      allowed = !list.error && items.some((item) => item.id === invitationId);
    }
    if (!allowed) return refusal(404, 'dbCore.errors.notFound');

    const digest = createHash('sha256').update(token.trim(), 'utf8').digest('hex');
    if (row.token_hash_hex !== digest) return refusal(403, 'dbCore.errors.forbidden');
    if (row.status !== 'pending' || row.expires_at.getTime() <= Date.now()) {
      return refusal(404, 'invitations.errors.invalidLink');
    }

    sent.push({ invitationId, link: `${TEST_APP_ORIGIN}/invite/${token}`, to: row.email });
    return { status: 200, body: { queued: true } };
  }

  return { mailed: () => [...sent], handle };
}

/** Installs the fake on the browser context. Counts nothing else; read `mailed()` in the spec. */
export async function installInvitationEmailFake(
  context: BrowserContext,
  fake: InvitationEmailFake = createInvitationEmailFake(),
): Promise<InvitationEmailFake> {
  await context.route('**/functions/v1/invitation-email', async (route: Route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: CORS });
      return;
    }
    const body = parseJson(request.postData());
    const answer = await fake.handle(request.headers().authorization, body);
    await route.fulfill({
      status: answer.status,
      headers: { ...CORS, 'content-type': 'application/json' },
      body: JSON.stringify(answer.body),
    });
  });
  return fake;
}
