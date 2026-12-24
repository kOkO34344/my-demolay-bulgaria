/**
 * The card payment of dues (M2f.5, M2f.7) on a running full stack, whose functions take payments
 * through the `sink` provider (render-slot-config.mjs sets PAYMENTS_PROVIDER=sink for the local test
 * stack only): a parent prepares a payment for the linked child, `payment-checkout` answers the app's
 * own return page and attaches the sink's session id, and a Stripe-shaped event signed with the
 * fake webhook secret records the payment once. A replay, a wrong signature and a wrong amount
 * change nothing. Also `dues-daily` through `scheduled`. Runs in CI (e2e-supabase.yml) and locally
 * with a full stack.
 */
import { randomUUID } from 'node:crypto';

import { beforeAll, describe, expect, it } from 'vitest';

import { sinkCheckoutEvent, sinkProviderSessionId } from '../_shared/core/providers/payments.ts';
import { signStripePayload } from '../_shared/core/providers/stripe.ts';
import {
  anonKey,
  appOrigins,
  fn,
  local,
  persona,
  query,
  resetLimits,
  rpc,
  running,
  tokenOf,
  url,
} from '../../tools/functions-stack';

interface Prepared {
  sessionId: string;
  amountCents: number;
  reference: string;
  aheadMonths: number;
}

const secret = local.STRIPE_WEBHOOK_SECRET ?? '';

/** Posts a raw event to the webhook, signed with `signWith` (the stack's secret by default). */
async function webhook(body: string, signWith = secret) {
  const response = await fetch(`${url}/functions/v1/payment-webhook`, {
    method: 'POST',
    headers: {
      apikey: anonKey,
      'content-type': 'application/json',
      'stripe-signature': await signStripePayload(signWith, body, Date.now()),
    },
    body,
  });
  return { status: response.status, body: (await response.json()) as { received: boolean } };
}

const paymentsOf = async (sessionId: string) =>
  (
    await query<{ n: string }>(
      'select count(*) as n from public.dues_payments where session_id = $1',
      [sessionId],
    )
  )[0]?.n;

const sessionState = async (sessionId: string) =>
  (
    await query<{ state: string; provider_session_id: string | null; amount_cents: string }>(
      'select state, provider_session_id, amount_cents from public.dues_provider_sessions where id = $1',
      [sessionId],
    )
  )[0];

describe.skipIf(!running)('dues card payments through the sink', () => {
  let parent: string;
  let child: string;

  beforeAll(async () => {
    await resetLimits();
    parent = await tokenOf('u-parent');
    child = persona('u-member').id;
  });

  const balance = async () =>
    (
      await rpc<{ balances: { current: { balanceCents: number } } }>(
        'dues_my_overview',
        { p_person: child },
        parent,
      )
    ).balances.current.balanceCents;

  /** The parent prepares one month ahead (always something to pay) and opens the hosted page. */
  async function checkout(): Promise<Prepared> {
    const prepared = await rpc<Prepared>(
      'dues_checkout_prepare',
      { p_person: child, p_ledger: 'current', p_ahead_months: 1, p_request_id: randomUUID() },
      parent,
    );
    const answer = await fn<{ url: string }>('payment-checkout', {
      token: parent,
      headers: { origin: appOrigins[0] ?? '' },
      body: { sessionId: prepared.sessionId },
    });
    expect(answer.status).toBe(200);
    const page = new URL(answer.body.url);
    expect(page.origin).toBe(appOrigins[0]);
    expect(page.pathname).toBe('/dues');
    expect(page.searchParams.get('checkout')).toBe('success');
    expect(page.searchParams.get('session')).toBe(prepared.sessionId);
    expect((await sessionState(prepared.sessionId))?.provider_session_id).toBe(
      sinkProviderSessionId(prepared.sessionId),
    );
    return prepared;
  }

  it('records a paid checkout once, and a replay changes nothing', async () => {
    const before = await balance();
    const prepared = await checkout();
    const event = sinkCheckoutEvent({
      eventId: `evt_it_${randomUUID().replace(/-/g, '')}`,
      providerSessionId: sinkProviderSessionId(prepared.sessionId),
      amountCents: prepared.amountCents,
    });

    expect(await webhook(event)).toEqual({ status: 200, body: { received: true } });
    expect(await paymentsOf(prepared.sessionId)).toBe('1');
    expect((await sessionState(prepared.sessionId))?.state).toBe('paid');
    const after = await balance();
    expect(after).toBe(before - prepared.amountCents);

    expect(await webhook(event)).toEqual({ status: 200, body: { received: true } });
    expect(await paymentsOf(prepared.sessionId)).toBe('1');
    expect(await balance()).toBe(after);
  });

  it('refuses a wrong signature and rejects an amount that differs from the session', async () => {
    const prepared = await checkout();
    const providerSessionId = sinkProviderSessionId(prepared.sessionId);
    const forged = sinkCheckoutEvent({
      eventId: `evt_it_${randomUUID().replace(/-/g, '')}`,
      providerSessionId,
      amountCents: prepared.amountCents,
    });
    expect(await webhook(forged, 'whsec_not_the_secret')).toEqual({
      status: 400,
      body: { received: false },
    });
    expect((await sessionState(prepared.sessionId))?.state).toBe('pending');

    const before = await balance();
    const short = sinkCheckoutEvent({
      eventId: `evt_it_${randomUUID().replace(/-/g, '')}`,
      providerSessionId,
      amountCents: prepared.amountCents - 1,
    });
    expect(await webhook(short)).toEqual({ status: 200, body: { received: true } });
    expect(await paymentsOf(prepared.sessionId)).toBe('0');
    expect((await sessionState(prepared.sessionId))?.state).toBe('rejected');
    expect(await balance()).toBe(before);
  });

  it('refuses another account the session, and a body that names an amount', async () => {
    const prepared = await rpc<Prepared>(
      'dues_checkout_prepare',
      { p_person: child, p_ledger: 'current', p_ahead_months: 1, p_request_id: randomUUID() },
      parent,
    );
    const stranger = await fn('payment-checkout', {
      token: await tokenOf('u-advisor'),
      headers: { origin: appOrigins[0] ?? '' },
      body: { sessionId: prepared.sessionId },
    });
    expect(stranger.status).toBe(404);
    const priced = await fn('payment-checkout', {
      token: parent,
      headers: { origin: appOrigins[0] ?? '' },
      body: { sessionId: prepared.sessionId, amountCents: 1 },
    });
    expect(priced.status).toBe(422);
    expect((await sessionState(prepared.sessionId))?.provider_session_id).toBeNull();
  });

  it('runs dues-daily through scheduled, and a second run of the day creates nothing', async () => {
    const run = () =>
      fn<{ job: string; ok: boolean; summary: Record<string, number | string> }>('scheduled', {
        headers: { 'x-dm-cron-key': local.CRON_SECRET ?? '' },
        body: { job: 'dues-daily' },
      });
    const first = await run();
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ job: 'dues-daily', ok: true });
    const second = await run();
    expect(second.body).toMatchObject({ ok: true, summary: { created: 0, reminders: 0 } });
  });
});
