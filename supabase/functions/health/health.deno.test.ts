import { assertEquals, assertMatch } from '@std/assert';

import { healthResponseSchema } from '../../contracts/functions.ts';
import { healthHandler } from './handler.ts';

const env = {
  DM_ENV: 'local',
  APP_ORIGINS: 'http://localhost:5009',
  CODE_HMAC_PEPPER: 'test-pepper',
  CRON_SECRET: 'test-cron',
  SCHEDULER_KEY: 'test-scheduler',
  CLIENT_IP_HEADER: 'x-real-ip',
};

const quiet = () => {};

const get = (headers: Record<string, string> = {}) =>
  new Request('http://localhost/health', { headers });

Deno.test('without the cron key only ok is answered', async () => {
  const variants: Record<string, string>[] = [
    {},
    { 'x-dm-cron-key': 'wrong' },
    { 'x-dm-cron-key': 'test-scheduler' },
  ];
  for (const headers of variants) {
    const response = await healthHandler(env, quiet)(get(headers));
    assertEquals(response.status, 200);
    assertEquals(await response.json(), { ok: true });
  }
});

Deno.test('the cron key gets the full shape and no secret', async () => {
  const response = await healthHandler(
    env,
    quiet,
  )(get({ 'x-dm-cron-key': 'test-cron', 'x-real-ip': '192.0.2.7' }));
  const text = await response.text();
  const body = healthResponseSchema.parse(JSON.parse(text));
  assertEquals(body.env, 'local');
  assertEquals(body.providers, { email: 'sink', sms: 'sink', payments: 'disabled' });
  assertMatch(body.clientIpTag ?? '', /^[0-9a-f]{8}$/);
  assertEquals(/test-cron|test-pepper|test-scheduler|192\.0\.2/.test(text), false);
});

Deno.test('the client tag is null without the header and ignores forged ones', async () => {
  const response = await healthHandler(
    env,
    quiet,
  )(get({ 'x-dm-cron-key': 'test-cron', 'x-forwarded-for': '203.0.113.1' }));
  assertEquals((await response.json()).clientIpTag, null);
});

Deno.test(
  'reports the payments provider, and a disabled one is healthy in production',
  async () => {
    const production = {
      ...env,
      DM_ENV: 'production',
      EMAIL_PROVIDER: 'resend',
      SMS_PROVIDER: 'none',
      RESEND_API_KEY: 'fake',
      SEND_EMAIL_HOOK_SECRET: 'fake',
      SEND_SMS_HOOK_SECRET: 'fake',
    };
    const disabled = await healthHandler(production, quiet)(get({ 'x-dm-cron-key': 'test-cron' }));
    assertEquals(disabled.status, 200);
    assertEquals((await disabled.json()).providers.payments, 'disabled');
    const sink = await healthHandler(
      { ...production, PAYMENTS_PROVIDER: 'sink', STRIPE_WEBHOOK_SECRET: 'whsec_test' },
      quiet,
    )(get());
    assertEquals(sink.status, 503, 'a sink payments provider is unsafe in production');
    const stripe = await healthHandler(
      { ...production, PAYMENTS_PROVIDER: 'stripe', STRIPE_SECRET_KEY: 'sk_live_fake' },
      quiet,
    )(get({ 'x-dm-cron-key': 'test-cron' }));
    assertEquals(stripe.status, 503, 'Stripe without its webhook secret is unsafe');
    const text = await stripe.text();
    assertEquals(text.includes('sk_live_fake'), false);
  },
);

Deno.test('an unsafe or unreadable production configuration answers 503', async () => {
  for (const broken of [{ ...env, DM_ENV: 'production' }, { ...env, DM_ENV: 'prod' }, {}]) {
    const response = await healthHandler(broken, quiet)(get());
    assertEquals(response.status, 503);
    assertEquals(await response.json(), { ok: false });
  }
});

Deno.test('a foreign origin is refused and a listed one is echoed', async () => {
  const handler = healthHandler(env, quiet);
  const foreign = await handler(get({ origin: 'https://evil.example' }));
  assertEquals(foreign.status, 403);
  assertEquals((await foreign.json()).error.key, 'edgeErrors.errors.originNotAllowed');
  const listed = await handler(get({ origin: 'http://localhost:5009' }));
  assertEquals(listed.headers.get('access-control-allow-origin'), 'http://localhost:5009');
});
