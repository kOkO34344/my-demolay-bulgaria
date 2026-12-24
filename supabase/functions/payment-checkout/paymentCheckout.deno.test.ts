import { assert, assertEquals } from '@std/assert';

import {
  functionErrorBodySchema,
  paymentCheckoutResponseSchema,
} from '../../contracts/functions.ts';
import type { Config } from '../_shared/core/config.ts';
import type { PostgrestLike } from '../_shared/core/errors.ts';
import {
  createPaymentProvider,
  disabledPaymentProvider,
  sinkProviderSessionId,
  type PaymentProvider,
} from '../_shared/core/providers/payments.ts';
import type { RpcClient } from '../_shared/core/signupCounters.ts';
import { CHECKOUTS_PER_HOUR, paymentCheckoutHandler, returnUrls } from './flow.ts';

/** Fake values only; no network, no key. */
const ENV = {
  DM_ENV: 'local',
  APP_ORIGINS: 'http://localhost:5010',
  CODE_HMAC_PEPPER: 'test-pepper',
  PAYMENTS_PROVIDER: 'sink',
  STRIPE_WEBHOOK_SECRET: 'whsec_test_local_0001',
};
const NOW = Date.parse('2027-01-10T09:00:00Z');
const USER = '33333333-3333-4333-8333-333333333333';
const SESSION = '6f1c2d3e-4a5b-4c6d-8e7f-001122334455';
const PERSON = 'd0e50000-0000-4000-8000-000000000102';

const session = {
  sessionId: SESSION,
  personId: PERSON,
  ledger: 'current',
  amountCents: 2400,
  currency: 'EUR',
  reference: 'DM-990102-2027-01',
  expiresAt: '2027-01-11T09:00:00+00:00',
  providerSessionId: null,
};

interface Options {
  provider?: (config: Config) => PaymentProvider;
  session?: Record<string, unknown>;
  sqlError?: PostgrestLike;
  attachError?: PostgrestLike;
  refused?: boolean;
  env?: Record<string, string>;
}

function world(options: Options = {}) {
  const calls: { fn: string; args: Record<string, unknown>; as: string }[] = [];
  const lines: string[] = [];
  const service: RpcClient = {
    rpc(fn, args) {
      calls.push({ fn, args, as: 'service' });
      if (fn === 'service_counter_take') {
        return Promise.resolve({
          data: { allowed: !options.refused, resetsAt: '2027-01-10T10:00:00Z' },
          error: null,
        });
      }
      if (options.attachError) return Promise.resolve({ data: null, error: options.attachError });
      return Promise.resolve({
        data: { sessionId: args.p_session, state: 'pending' },
        error: null,
      });
    },
  };
  const user: RpcClient = {
    rpc(fn, args) {
      calls.push({ fn, args, as: 'user' });
      return Promise.resolve(
        options.sqlError
          ? { data: null, error: options.sqlError }
          : { data: { ...session, ...options.session }, error: null },
      );
    },
  };
  const handler = paymentCheckoutHandler(
    { ...ENV, ...options.env },
    {
      service: () => service,
      user: () => user,
      verify: (jwt) =>
        Promise.resolve(jwt === 'good' ? { sub: USER, role: 'authenticated' } : null),
      provider:
        options.provider ??
        ((config) => createPaymentProvider(config, { fetch: () => Promise.reject() })),
      now: () => NOW,
      write: (line) => lines.push(line),
    },
  );
  const call = async (
    payload: unknown = { sessionId: SESSION },
    jwt: string | null = 'good',
  ): Promise<{ status: number; body: Record<string, unknown> }> => {
    const response = await handler(
      new Request('http://kong:8000/payment-checkout', {
        method: 'POST',
        headers: { ...(jwt && { authorization: `Bearer ${jwt}` }) },
        body: JSON.stringify(payload),
      }),
    );
    return { status: response.status, body: await response.json() };
  };
  const called = (fn: string) => calls.filter((c) => c.fn === fn);
  return { call, calls, called, lines };
}

Deno.test(
  'the sink: reads the session as the caller, attaches the provider id, answers the page',
  async () => {
    const w = world();
    const { status, body } = await w.call();
    assertEquals(status, 200);
    const answer = paymentCheckoutResponseSchema.parse(body);
    const url = new URL(answer.url);
    assertEquals(url.origin, 'http://localhost:5010');
    assertEquals(url.pathname, '/dues');
    assertEquals(url.searchParams.get('person'), PERSON);
    assertEquals(url.searchParams.get('checkout'), 'success');
    const read = w.called('dues_checkout_session');
    assertEquals(
      read.map((c) => [c.as, c.args]),
      [['user', { p_session: SESSION }]],
    );
    const attach = w.called('service_dues_session_attach');
    assertEquals(
      attach.map((c) => [c.as, c.args]),
      [['service', { p_session: SESSION, p_provider_session_id: sinkProviderSessionId(SESSION) }]],
    );
    const take = w.called('service_counter_take')[0]!;
    assertEquals(
      [take.args.p_kind, take.args.p_max, take.args.p_unit],
      ['checkout', CHECKOUTS_PER_HOUR, 'hour'],
    );
    assert(!JSON.stringify(take.args).includes(USER), 'the counter subject is a keyed hash');
  },
);

Deno.test(
  'the amount sent to the provider is the one SQL stored; the client cannot send one',
  async () => {
    let seen: number | undefined;
    const capture: PaymentProvider = {
      name: 'stripe',
      enabled: true,
      createCheckout(input) {
        seen = input.amountCents;
        assertEquals(input.currency, 'EUR');
        assertEquals(input.reference, 'DM-990102-2027-01');
        return Promise.resolve({
          url: 'https://checkout.stripe.com/c/pay/cs_1',
          providerSessionId: 'cs_1',
        });
      },
      verifyWebhook: () => Promise.resolve({ ok: false, reason: 'bad_signature' }),
    };
    const w = world({ provider: () => capture });
    const ok = await w.call();
    assertEquals(ok.status, 200);
    assertEquals(seen, 2400);
    const forged = await w.call({ sessionId: SESSION, amountCents: 1 });
    assertEquals(forged.status, 422, 'an amount from the client is refused by the strict schema');
    functionErrorBodySchema.parse(forged.body);
  },
);

Deno.test('with payments disabled the function refuses before reading anything', async () => {
  const w = world({ provider: () => disabledPaymentProvider() });
  const { status, body } = await w.call();
  assertEquals(status, 409);
  assertEquals(functionErrorBodySchema.parse(body).error.key, 'dues.errors.providerDisabled');
  assertEquals(w.calls, []);
});

Deno.test('the default configuration is payments disabled', async () => {
  const w = world({ env: { PAYMENTS_PROVIDER: '' } });
  const { status, body } = await w.call();
  assertEquals(status, 409);
  assertEquals((body.error as { key: string }).key, 'dues.errors.providerDisabled');
});

Deno.test('no token, a bad token, or an anon key is 401 and touches nothing', async () => {
  const w = world();
  for (const jwt of [null, 'bad']) {
    const { status } = await w.call({ sessionId: SESSION }, jwt);
    assertEquals(status, 401);
  }
  assertEquals(w.calls, []);
});

Deno.test(
  "another account's session, or a paid one, is refused by SQL and nothing is attached",
  async () => {
    for (const [sqlError, status, key] of [
      [{ code: 'PT404', message: 'dbCore.errors.notFound' }, 404, 'dbCore.errors.notFound'],
      [{ code: 'PT409', message: 'dues.errors.sessionState' }, 409, 'dues.errors.sessionState'],
    ] as const) {
      const w = world({ sqlError });
      const answer = await w.call();
      assertEquals(answer.status, status);
      assertEquals((answer.body.error as { key: string }).key, key);
      assertEquals(w.called('service_dues_session_attach'), []);
    }
  },
);

Deno.test('a session about to expire is refused: the app prepares a new one', async () => {
  const w = world({ session: { expiresAt: '2027-01-10T09:20:00+00:00' } });
  const { status, body } = await w.call();
  assertEquals(status, 409);
  assertEquals((body.error as { key: string }).key, 'dues.errors.sessionState');
  assertEquals(w.called('service_dues_session_attach'), []);
});

Deno.test('the rate limit answers 429', async () => {
  const w = world({ refused: true });
  const { status } = await w.call();
  assertEquals(status, 429);
  assertEquals(w.called('dues_checkout_session'), []);
});

Deno.test('an unexpected session answer is a 500 with no detail', async () => {
  const w = world({ session: { amountCents: '2400' } });
  const { status, body } = await w.call();
  assertEquals(status, 500);
  assertEquals((body.error as { key: string }).key, 'edgeErrors.errors.serverError');
  assertEquals(w.called('service_dues_session_attach'), []);
});

Deno.test('a broken payments configuration is 503 and names nothing', async () => {
  const w = world({ env: { PAYMENTS_PROVIDER: 'stripe', STRIPE_SECRET_KEY: 'sk_live_fake' } });
  const { status, body } = await w.call();
  assertEquals(status, 503);
  assert(!JSON.stringify(body).includes('sk_live_fake'));
  assert(!w.lines.join('\n').includes('sk_live_fake'));
});

Deno.test('the return pages are built from APP_ORIGINS only, old debts on /dues/old', () => {
  const urls = returnUrls(
    { appBaseUrl: 'https://app.example.org' },
    { sessionId: SESSION, personId: PERSON, ledger: 'legacy' },
  );
  assertEquals(new URL(urls.successUrl).pathname, '/dues/old');
  assertEquals(new URL(urls.cancelUrl).searchParams.get('checkout'), 'cancelled');
  assert(urls.successUrl.startsWith('https://app.example.org/'));
});
