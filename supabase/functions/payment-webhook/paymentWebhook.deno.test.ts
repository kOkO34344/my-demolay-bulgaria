import { assert, assertEquals } from '@std/assert';

import { paymentWebhookResponseSchema } from '../../contracts/functions.ts';
import type { PostgrestLike } from '../_shared/core/errors.ts';
import { createPaymentProvider, sinkCheckoutEvent } from '../_shared/core/providers/payments.ts';
import { signStripePayload } from '../_shared/core/providers/stripe.ts';
import type { RpcClient } from '../_shared/core/signupCounters.ts';
import { paymentWebhookHandler } from './handler.ts';

/** Fake values only. */
const SECRET = 'whsec_test_local_0001';
const ENV = {
  DM_ENV: 'local',
  APP_ORIGINS: 'http://localhost:5010',
  PAYMENTS_PROVIDER: 'sink',
  STRIPE_WEBHOOK_SECRET: SECRET,
};
const NOW = Date.parse('2027-01-10T09:00:00Z');

/**
 * A fake of `service_dues_provider_event` with its rules: a repeated event id is ignored, a
 * payment is applied once while the session is pending and only for the session's amount in EUR.
 */
function ledger(options: { fail?: PostgrestLike } = {}) {
  const events = new Set<string>();
  const sessions = new Map([['cs_sink_1', { amount: 2400, state: 'pending' }]]);
  const payments: { session: string; amount: number }[] = [];
  const calls: Record<string, unknown>[] = [];
  const service: RpcClient = {
    rpc(fn, args) {
      assertEquals(fn, 'service_dues_provider_event');
      calls.push(args);
      if (options.fail) return Promise.resolve({ data: null, error: options.fail });
      const id = String(args.p_event_id);
      if (events.has(id)) {
        return Promise.resolve({
          data: { state: 'ignored', reason: 'replay', paymentId: null },
          error: null,
        });
      }
      events.add(id);
      const session = sessions.get(String(args.p_provider_session_id));
      let state = 'rejected';
      let reason: string | null = 'unknown_session';
      if (args.p_type === 'charge.refunded') reason = 'refund_manual';
      else if (session && args.p_type === 'checkout.session.expired') {
        session.state = 'expired';
        [state, reason] = ['applied', null];
      } else if (session && session.state !== 'pending') reason = 'session_not_pending';
      else if (session && args.p_amount_cents !== session.amount) reason = 'amount_mismatch';
      else if (session && args.p_currency !== 'EUR') reason = 'currency_mismatch';
      else if (session) {
        session.state = 'paid';
        payments.push({ session: String(args.p_provider_session_id), amount: session.amount });
        [state, reason] = ['applied', null];
      }
      return Promise.resolve({ data: { state, reason, paymentId: null }, error: null });
    },
  };
  return { service, payments, calls, sessions };
}

function world(options: { env?: Record<string, string>; fail?: PostgrestLike } = {}) {
  const db = ledger(options);
  const lines: string[] = [];
  let connected = 0;
  const handler = paymentWebhookHandler(
    { ...ENV, ...options.env },
    {
      service: () => {
        connected += 1;
        return db.service;
      },
      provider: (config) => createPaymentProvider(config, { fetch: () => Promise.reject() }),
      now: () => NOW,
      write: (line) => lines.push(line),
    },
  );
  const post = async (body: string, signature: string | null) => {
    const response = await handler(
      new Request('http://kong:8000/payment-webhook', {
        method: 'POST',
        headers: { ...(signature !== null && { 'stripe-signature': signature }) },
        body,
      }),
    );
    return { status: response.status, body: await response.json() };
  };
  const send = async (body: string, at = NOW, secret = SECRET) =>
    post(body, await signStripePayload(secret, body, at));
  return { ...db, post, send, lines, connected: () => connected };
}

const paid = (eventId: string, amountCents = 2400, currency = 'eur') =>
  sinkCheckoutEvent({ eventId, providerSessionId: 'cs_sink_1', amountCents, currency });

Deno.test('a correctly signed event completes a pending session exactly once', async () => {
  const w = world();
  const first = await w.send(paid('evt_1'));
  assertEquals(first.status, 200);
  assertEquals(paymentWebhookResponseSchema.parse(first.body), { received: true });
  const replay = await w.send(paid('evt_1'));
  assertEquals(replay.status, 200);
  assertEquals(w.payments, [{ session: 'cs_sink_1', amount: 2400 }]);
  assertEquals(w.calls[0], {
    p_event_id: 'evt_1',
    p_type: 'checkout.session.completed',
    p_provider_session_id: 'cs_sink_1',
    p_amount_cents: 2400,
    p_currency: 'EUR',
    p_provider_ref: 'pi_sink_evt_1',
  });
  // A second event for the paid session pays nothing either.
  await w.send(paid('evt_2'));
  assertEquals(w.payments.length, 1);
});

Deno.test('a wrong amount or currency creates no payment and still answers 200', async () => {
  for (const body of [paid('evt_a', 2399), paid('evt_c', 2400, 'bgn')]) {
    const w = world();
    const answer = await w.send(body);
    assertEquals(answer.status, 200);
    assertEquals(w.payments, []);
  }
});

Deno.test(
  'a tampered body, an old timestamp, another secret or no signature: 400 and no database call',
  async () => {
    const w = world();
    const body = paid('evt_t');
    const signature = await signStripePayload(SECRET, body, NOW);
    const cases = [
      await w.post(body.replace('2400', '1'), signature),
      await w.send(body, NOW - 6 * 60 * 1000),
      await w.send(body, NOW, 'whsec_other'),
      await w.post(body, null),
    ];
    for (const answer of cases) {
      assertEquals(answer.status, 400);
      assertEquals(answer.body, { received: false });
    }
    assertEquals(w.connected(), 0);
    assertEquals(w.payments, []);
  },
);

Deno.test('with payments disabled the webhook answers 200 and does nothing', async () => {
  const w = world({ env: { PAYMENTS_PROVIDER: 'disabled' } });
  const answer = await w.send(paid('evt_d'));
  assertEquals(answer.status, 200);
  assertEquals(answer.body, { received: true });
  assertEquals(w.connected(), 0);
});

Deno.test(
  'a checkout completed unpaid and an unrelated type are acknowledged without a database call',
  async () => {
    const w = world();
    const unpaid = sinkCheckoutEvent({
      eventId: 'evt_u',
      providerSessionId: 'cs_sink_1',
      amountCents: 2400,
      paymentStatus: 'unpaid',
    });
    const other = JSON.stringify({
      id: 'evt_o',
      type: 'customer.created',
      data: { object: { id: 'cus_1' } },
    });
    for (const body of [unpaid, other]) assertEquals((await w.send(body)).status, 200);
    assertEquals(w.connected(), 0);
  },
);

Deno.test(
  'an expiry and a refund reach SQL (the refund is handled by hand and alerted there)',
  async () => {
    const w = world();
    const expired = sinkCheckoutEvent({
      eventId: 'evt_e',
      providerSessionId: 'cs_sink_1',
      amountCents: 2400,
      type: 'checkout.session.expired',
    });
    assertEquals((await w.send(expired)).status, 200);
    assertEquals(w.sessions.get('cs_sink_1')?.state, 'expired');
    const refund = JSON.stringify({
      id: 'evt_r',
      type: 'charge.refunded',
      data: {
        object: { id: 'ch_1', amount_refunded: 800, currency: 'eur', payment_intent: 'pi_1' },
      },
    });
    assertEquals((await w.send(refund)).status, 200);
    assertEquals(w.calls.at(-1), {
      p_event_id: 'evt_r',
      p_type: 'charge.refunded',
      p_provider_session_id: null,
      p_amount_cents: 800,
      p_currency: 'EUR',
      p_provider_ref: 'pi_1',
    });
    assertEquals(w.payments, []);
  },
);

Deno.test('a database failure is a 5xx so Stripe retries', async () => {
  const w = world({ fail: { code: 'XX000', message: 'connection lost' } });
  const answer = await w.send(paid('evt_f'));
  assertEquals(answer.status, 500);
  assert(!JSON.stringify(answer.body).includes('connection lost'));
});

Deno.test('logs the event id and the outcome, never the body', async () => {
  const w = world();
  await w.send(paid('evt_log'));
  const text = w.lines.join('\n');
  assert(text.includes('evt_log'));
  assert(text.includes('"outcome":"applied"'));
  assert(!text.includes('cs_sink_1'), 'no provider session id');
  assert(!text.includes('amount_total'));
});

Deno.test('a sink configuration in production cannot start', async () => {
  const w = world({ env: { DM_ENV: 'production' } });
  const answer = await w.send(paid('evt_p'));
  assertEquals(answer.status, 503);
  assertEquals(w.connected(), 0);
});
