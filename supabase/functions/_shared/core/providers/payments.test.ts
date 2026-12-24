import { createHmac } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { parseConfig } from '../config.ts';
import { EdgeError } from '../errors.ts';
import {
  createPaymentProvider,
  disabledPaymentProvider,
  sinkCheckoutEvent,
  sinkPaymentProvider,
  sinkProviderSessionId,
  type CheckoutInput,
} from './payments.ts';
import {
  parseStripeEvent,
  signStripePayload,
  STRIPE_API,
  stripeCheckoutForm,
  stripePaymentProvider,
  verifyStripeSignature,
} from './stripe.ts';
import type { Fetch } from './types.ts';

/** Fake values only: no real key, no network. */
const SECRET = 'whsec_test_not_a_real_secret_0001';
const NOW = Date.parse('2027-01-10T09:00:00Z');
const SESSION = '6f1c2d3e-4a5b-4c6d-8e7f-001122334455';

const headers = (signature: string | null) => ({
  get: (name: string) => (name.toLowerCase() === 'stripe-signature' ? signature : null),
});

const input: CheckoutInput = {
  sessionId: SESSION,
  amountCents: 2400,
  currency: 'EUR',
  reference: 'DM-990102-2027-01',
  description: 'Членски внос / Membership dues DM-990102-2027-01',
  successUrl: 'https://app.example.org/dues?checkout=success',
  cancelUrl: 'https://app.example.org/dues?checkout=cancelled',
  expiresAt: Math.floor(NOW / 1000) + 3600,
};

const body = sinkCheckoutEvent({
  eventId: 'evt_test_1',
  providerSessionId: 'cs_test_1',
  amountCents: 2400,
});

describe('the Stripe-Signature check', () => {
  it('signs as Stripe documents it: HMAC-SHA256 of "<t>.<body>" keyed with the whole secret', async () => {
    const header = await signStripePayload(SECRET, body, NOW);
    const t = Math.floor(NOW / 1000);
    const expected = createHmac('sha256', SECRET).update(`${t}.${body}`).digest('hex');
    expect(header).toBe(`t=${t},v1=${expected}`);
  });

  it('accepts a correct signature, also among several v1 values', async () => {
    const header = await signStripePayload(SECRET, body, NOW);
    expect(await verifyStripeSignature({ secret: SECRET, header, body, nowMs: NOW })).toEqual({
      ok: true,
    });
    const rotated = `${header.split(',')[0]},v1=${'0'.repeat(64)},${header.split(',')[1]},v0=x`;
    expect(
      await verifyStripeSignature({ secret: SECRET, header: rotated, body, nowMs: NOW }),
    ).toEqual({ ok: true });
  });

  it.each([
    ['a tampered body', { body: body.replace('2400', '2401') }, 'bad_signature'],
    ['another secret', { secret: 'whsec_other' }, 'bad_signature'],
    ['a timestamp older than five minutes', { nowMs: NOW + 301_000 }, 'stale'],
    ['a timestamp from the future', { nowMs: NOW - 301_000 }, 'stale'],
  ])('refuses %s', async (_, override, reason) => {
    const header = await signStripePayload(SECRET, body, NOW);
    const result = await verifyStripeSignature({
      secret: SECRET,
      header,
      body,
      nowMs: NOW,
      ...override,
    });
    expect(result).toEqual({ ok: false, reason });
  });

  it.each([null, '', 't=123', 'v1=abc', 'garbage', `t=x,v1=${'a'.repeat(64)}`])(
    'refuses the header %j as missing',
    async (header) => {
      expect(await verifyStripeSignature({ secret: SECRET, header, body, nowMs: NOW })).toEqual({
        ok: false,
        reason: 'missing_header',
      });
    },
  );

  it('accepts a timestamp within the tolerance', async () => {
    const header = await signStripePayload(SECRET, body, NOW);
    for (const nowMs of [NOW + 299_000, NOW - 299_000]) {
      expect((await verifyStripeSignature({ secret: SECRET, header, body, nowMs })).ok).toBe(true);
    }
  });
});

describe('parseStripeEvent', () => {
  const event = (type: string, object: Record<string, unknown>) =>
    JSON.stringify({ id: 'evt_1', type, data: { object } });

  it('reads a paid checkout: session id, amount, currency and payment intent', () => {
    expect(
      parseStripeEvent(
        event('checkout.session.completed', {
          id: 'cs_test_1',
          amount_total: 2400,
          currency: 'eur',
          payment_status: 'paid',
          payment_intent: 'pi_1',
          metadata: { sessionId: SESSION, amount: '1' },
          customer_details: { email: 'payer@example.org', name: 'Someone' },
        }),
      ),
    ).toEqual({
      kind: 'payment',
      eventId: 'evt_1',
      type: 'checkout.session.completed',
      providerSessionId: 'cs_test_1',
      amountCents: 2400,
      currency: 'EUR',
      providerRef: 'pi_1',
    });
  });

  it('waits for the async success of a checkout completed unpaid', () => {
    expect(
      parseStripeEvent(
        event('checkout.session.completed', { id: 'cs_1', payment_status: 'unpaid' }),
      ),
    ).toEqual({
      kind: 'ignored',
      eventId: 'evt_1',
      type: 'checkout.session.completed',
      reason: 'not_paid',
    });
    expect(
      parseStripeEvent(
        event('checkout.session.async_payment_succeeded', {
          id: 'cs_1',
          amount_total: 800,
          currency: 'eur',
        }),
      ),
    ).toMatchObject({ kind: 'payment', amountCents: 800, providerRef: null });
  });

  it('reads an expiry and a refund, and ignores other types', () => {
    expect(parseStripeEvent(event('checkout.session.expired', { id: 'cs_1' }))).toEqual({
      kind: 'expired',
      eventId: 'evt_1',
      type: 'checkout.session.expired',
      providerSessionId: 'cs_1',
    });
    expect(
      parseStripeEvent(
        event('charge.refunded', {
          id: 'ch_1',
          amount_refunded: 800,
          currency: 'eur',
          payment_intent: 'pi_1',
        }),
      ),
    ).toEqual({
      kind: 'refund',
      eventId: 'evt_1',
      type: 'charge.refunded',
      amountCents: 800,
      currency: 'EUR',
      providerRef: 'pi_1',
    });
    expect(parseStripeEvent(event('customer.created', { id: 'cus_1' }))).toMatchObject({
      kind: 'ignored',
      reason: 'unhandled_type',
    });
  });

  it('passes a missing or odd amount on as null, so SQL rejects it as a mismatch', () => {
    for (const amount_total of [undefined, '2400', 24.5, -1]) {
      expect(
        parseStripeEvent(
          event('checkout.session.completed', {
            id: 'cs_1',
            payment_status: 'paid',
            amount_total,
            currency: 'eur',
          }),
        ),
      ).toMatchObject({ kind: 'payment', amountCents: null });
    }
  });

  it.each([
    '',
    'not json',
    '[]',
    '{"id":"evt_1"}',
    '{"id":"evt 1","type":"x","data":{"object":{}}}',
  ])('refuses the malformed body %j', (raw) => {
    expect(parseStripeEvent(raw)).toBeNull();
  });
});

describe('the Stripe adapter', () => {
  function fakeFetch(answer: { status?: number; body?: unknown } | Error) {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetch: Fetch = (url, init) => {
      calls.push({ url, init });
      if (answer instanceof Error) return Promise.reject(answer);
      return Promise.resolve(
        new Response(JSON.stringify(answer.body ?? {}), { status: answer.status ?? 200 }),
      );
    };
    return { fetch, calls };
  }
  const config = { secretKey: 'sk_test_fake', webhookSecret: SECRET };

  it('creates a hosted Checkout with the SQL amount, form-encoded, idempotent per session', async () => {
    const fake = fakeFetch({
      body: { id: 'cs_test_1', url: 'https://checkout.stripe.com/c/pay/cs_test_1' },
    });
    const provider = stripePaymentProvider(config, { fetch: fake.fetch });
    expect(await provider.createCheckout(input)).toEqual({
      url: 'https://checkout.stripe.com/c/pay/cs_test_1',
      providerSessionId: 'cs_test_1',
    });
    const [call] = fake.calls;
    expect(call?.url).toBe(`${STRIPE_API}/checkout/sessions`);
    const sent = new Headers(call?.init.headers);
    expect(sent.get('authorization')).toBe('Bearer sk_test_fake');
    expect(sent.get('content-type')).toBe('application/x-www-form-urlencoded');
    expect(sent.get('idempotency-key')).toBe(`dm-checkout-${SESSION}`);
    const form = new URLSearchParams(call?.init.body as string);
    expect(Object.fromEntries(form)).toEqual({
      mode: 'payment',
      success_url: input.successUrl,
      cancel_url: input.cancelUrl,
      client_reference_id: SESSION,
      'metadata[sessionId]': SESSION,
      'payment_intent_data[metadata][sessionId]': SESSION,
      'line_items[0][quantity]': '1',
      'line_items[0][price_data][currency]': 'eur',
      'line_items[0][price_data][unit_amount]': '2400',
      'line_items[0][price_data][product_data][name]': input.description,
      expires_at: String(input.expiresAt),
    });
  });

  it.each([
    ['a refusal', { status: 400, body: { error: { message: 'Invalid' } } }],
    ['no hosted page', { body: { id: 'cs_test_1' } }],
    ['a page that is not https', { body: { id: 'cs_test_1', url: 'http://evil.example' } }],
    ['a network failure', new Error('offline')],
  ])('answers 503 and no text of Stripe for %s', async (_, answer) => {
    const provider = stripePaymentProvider(config, { fetch: fakeFetch(answer).fetch });
    const error = await provider.createCheckout(input).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(EdgeError);
    expect(error).toMatchObject({ status: 503, key: 'edgeErrors.errors.serverError' });
  });

  it('verifies, then parses, a webhook', async () => {
    const provider = stripePaymentProvider(config, { fetch: fakeFetch({}).fetch });
    const signed = headers(await signStripePayload(SECRET, body, NOW));
    expect(await provider.verifyWebhook(body, signed, NOW)).toMatchObject({
      ok: true,
      event: { kind: 'payment', amountCents: 2400 },
    });
    expect(await provider.verifyWebhook(body, headers(null), NOW)).toEqual({
      ok: false,
      reason: 'missing_header',
    });
    const junk = 'not json';
    expect(
      await provider.verifyWebhook(junk, headers(await signStripePayload(SECRET, junk, NOW)), NOW),
    ).toEqual({ ok: false, reason: 'bad_payload' });
  });

  it('builds the form from the input only', () => {
    const form = stripeCheckoutForm({ ...input, expiresAt: undefined, locale: 'bg' });
    expect(form.get('expires_at')).toBeNull();
    expect(form.get('locale')).toBe('bg');
  });
});

describe('the disabled and sink providers', () => {
  it('disabled: no checkout, and no webhook is trusted', async () => {
    const provider = disabledPaymentProvider();
    expect(provider.enabled).toBe(false);
    await expect(provider.createCheckout(input)).rejects.toMatchObject({
      status: 409,
      key: 'dues.errors.providerDisabled',
    });
    expect(await provider.verifyWebhook(body, headers('t=1,v1=x'), NOW)).toEqual({
      ok: false,
      reason: 'disabled',
    });
  });

  it('sink: the app page as the hosted page, a stable provider id, events signed with the secret', async () => {
    const provider = sinkPaymentProvider({ webhookSecret: SECRET });
    const first = await provider.createCheckout(input);
    expect(first).toEqual({
      url: input.successUrl,
      providerSessionId: sinkProviderSessionId(SESSION),
    });
    expect(await provider.createCheckout(input)).toEqual(first);
    expect(first.providerSessionId).toMatch(/^cs_sink_[0-9a-f]{32}$/);
    const event = sinkCheckoutEvent({
      eventId: 'evt_sink_1',
      providerSessionId: first.providerSessionId,
      amountCents: 2400,
    });
    expect(
      await provider.verifyWebhook(
        event,
        headers(await signStripePayload(SECRET, event, NOW)),
        NOW,
      ),
    ).toMatchObject({ ok: true, event: { kind: 'payment', currency: 'EUR' } });
    expect(
      await provider.verifyWebhook(
        event,
        headers(await signStripePayload('whsec_x', event, NOW)),
        NOW,
      ),
    ).toEqual({ ok: false, reason: 'bad_signature' });
  });
});

describe('createPaymentProvider', () => {
  const base = { APP_ORIGINS: 'https://app.example.org', DM_ENV: 'local' };
  const create = (env: Record<string, string>) =>
    createPaymentProvider(parseConfig({ ...base, ...env }), {
      fetch: () => Promise.reject(new Error('no network in tests')),
    });

  it('is disabled by default, in every environment', () => {
    expect(create({}).name).toBe('disabled');
    expect(create({ DM_ENV: 'production' }).name).toBe('disabled');
  });

  it('builds the sink and Stripe from their secrets', () => {
    expect(create({ PAYMENTS_PROVIDER: 'sink', STRIPE_WEBHOOK_SECRET: SECRET }).name).toBe('sink');
    expect(
      create({
        PAYMENTS_PROVIDER: 'stripe',
        STRIPE_SECRET_KEY: 'sk_test_fake',
        STRIPE_WEBHOOK_SECRET: SECRET,
      }).name,
    ).toBe('stripe');
  });

  it.each([
    [
      'a sink in production',
      { DM_ENV: 'production', PAYMENTS_PROVIDER: 'sink', STRIPE_WEBHOOK_SECRET: SECRET },
      'refused in production',
    ],
    ['a sink without its secret', { PAYMENTS_PROVIDER: 'sink' }, 'STRIPE_WEBHOOK_SECRET'],
    [
      'Stripe without its key',
      { PAYMENTS_PROVIDER: 'stripe', STRIPE_WEBHOOK_SECRET: SECRET },
      'STRIPE_SECRET_KEY',
    ],
    [
      'a live key outside production',
      {
        DM_ENV: 'staging',
        PAYMENTS_PROVIDER: 'stripe',
        STRIPE_SECRET_KEY: 'sk_live_fake',
        STRIPE_WEBHOOK_SECRET: SECRET,
      },
      'live Stripe key',
    ],
  ])('refuses %s, naming no value', (_, env, message) => {
    let error: unknown;
    try {
      create(env);
    } catch (e) {
      error = e;
    }
    expect(String(error)).toContain(message);
    expect(String(error)).not.toMatch(/sk_live_fake|whsec_test/);
  });
});
