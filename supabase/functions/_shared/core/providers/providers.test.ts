import { describe, expect, it, vi } from 'vitest';

import { parseConfig } from '../config.ts';
import { MemorySinkStore } from '../sinkStore.ts';
import { RESEND_URL, resendEmailProvider } from './emailResend.ts';
import { sinkEmailProvider } from './emailSink.ts';
import { createProviders } from './factory.ts';
import { sinkSmsProvider } from './smsSink.ts';
import { twilioSmsProvider } from './smsTwilio.ts';
import type { Fetch } from './types.ts';

const SECRET = 'fake-secret-key';
const email = {
  to: 'a@example.org',
  subject: 's',
  text: 't',
  html: '<p>t</p>',
  idempotencyKey: 'outbox:1',
};
const sms = { to: '359000000900', text: 't', idempotencyKey: 'signup:1:1' };

const answer = (status: number, body: unknown = {}, headers: Record<string, string> = {}) =>
  vi.fn<Fetch>(() => Promise.resolve(new Response(JSON.stringify(body), { status, headers })));

const adapters = [
  {
    name: 'Resend',
    okBody: { id: 'abc' },
    errorBody: { name: 'validation_error', message: `bad a@example.org ${SECRET}` },
    code: 'validation_error',
    send: (fetch: Fetch) =>
      resendEmailProvider({ apiKey: SECRET, from: 'x <x@example.org>' }, { fetch }).send(email),
    key: 'outbox:1',
  },
  {
    name: 'Twilio',
    okBody: { sid: 'abc' },
    errorBody: { code: 21211, message: `bad +359000000900 ${SECRET}` },
    code: 'twilio_21211',
    send: (fetch: Fetch) =>
      twilioSmsProvider({ accountSid: 'AC1', authToken: SECRET, from: 'DeMolay' }, { fetch }).send(
        sms,
      ),
    key: 'signup:1:1',
  },
];

describe.each(adapters)('$name', (adapter) => {
  it('sends with the idempotency key', async () => {
    const fetch = answer(200, adapter.okBody);
    expect(await adapter.send(fetch)).toEqual({ ok: true, providerId: 'abc' });
    const headers = fetch.mock.calls[0]?.[1].headers as Record<string, string>;
    expect(headers['Idempotency-Key']).toBe(adapter.key);
  });

  it('treats 429 and 5xx as transient and honours retry-after', async () => {
    expect(await adapter.send(answer(429, {}, { 'retry-after': '30' }))).toEqual({
      ok: false,
      error: { class: 'transient', code: 'http_429', retryAfterSeconds: 30, senderFault: true },
    });
    expect(await adapter.send(answer(503))).toEqual({
      ok: false,
      error: { class: 'transient', code: 'http_503' },
    });
  });

  it('treats other 4xx as permanent with a short code and no text of the answer', async () => {
    const result = await adapter.send(answer(422, adapter.errorBody));
    expect(result).toEqual({ ok: false, error: { class: 'permanent', code: adapter.code } });
    expect(JSON.stringify(result)).not.toContain(SECRET);
  });

  it('treats a network error as transient without showing it', async () => {
    const result = await adapter.send(() => Promise.reject(new Error(SECRET)));
    expect(result).toEqual({ ok: false, error: { class: 'transient', code: 'network' } });
  });
});

describe('request shapes', () => {
  it('posts JSON to Resend and a form to Twilio', async () => {
    const resend = answer(200, { id: 'a' });
    await adapters[0]!.send(resend);
    expect(resend.mock.calls[0]?.[0]).toBe(RESEND_URL);
    expect(JSON.parse(resend.mock.calls[0]?.[1].body as string)).toMatchObject({
      to: ['a@example.org'],
      from: 'x <x@example.org>',
    });
    const twilio = answer(201, { sid: 'b' });
    await adapters[1]!.send(twilio);
    expect(twilio.mock.calls[0]?.[0]).toContain('/2010-04-01/Accounts/AC1/Messages.json');
    const form = new URLSearchParams(twilio.mock.calls[0]?.[1].body as string);
    expect(Object.fromEntries(form)).toEqual({ To: '+359000000900', From: 'DeMolay', Body: 't' });
  });
});

describe('sinks', () => {
  it('store normalised recipients and list newest first', async () => {
    const store = new MemorySinkStore();
    await sinkEmailProvider(store).send({ ...email, to: ' A@Example.org ' });
    await sinkSmsProvider(store).send({ ...sms, to: '+359 000 000 900' });
    const items = await store.list({ limit: 10 });
    expect(items.map((item) => [item.channel, item.to])).toEqual([
      ['sms', '359000000900'],
      ['email', 'a@example.org'],
    ]);
  });

  it('report a failing store as transient', async () => {
    const broken = { put: () => Promise.reject(new Error('x')), list: () => Promise.resolve([]) };
    for (const result of [
      await sinkEmailProvider(broken).send(email),
      await sinkSmsProvider(broken).send(sms),
    ]) {
      expect(result).toMatchObject({ ok: false, error: { class: 'transient' } });
    }
  });
});

describe('createProviders', () => {
  const real = {
    EMAIL_PROVIDER: 'resend',
    SMS_PROVIDER: 'twilio',
    RESEND_API_KEY: SECRET,
    TWILIO_ACCOUNT_SID: 'AC1',
    TWILIO_AUTH_TOKEN: SECRET,
    TWILIO_FROM: 'DeMolay',
    APP_ORIGINS: 'https://app.example.org',
  };
  const build = (
    env: Record<string, string>,
    fetch: Fetch = answer(200, { id: 'x', sid: 'x' }),
  ) => {
    const store = new MemorySinkStore();
    const providers = createProviders(parseConfig({ ...real, ...env }), {
      fetch,
      sinkStore: store,
    });
    return { store, providers };
  };

  it('refuses a sink, a list and a missing key in production', () => {
    expect(() => build({ DM_ENV: 'production', EMAIL_PROVIDER: 'sink' })).toThrow('sink');
    expect(() => build({ DM_ENV: 'other', SMS_PROVIDER: 'sink' })).toThrow('sink');
    expect(() => build({ DM_ENV: 'production', STAGING_MAIL_ALLOWLIST: 'a@example.org' })).toThrow(
      'STAGING_MAIL_ALLOWLIST',
    );
    expect(() => build({ DM_ENV: 'production', RESEND_API_KEY: '' })).toThrow('RESEND_API_KEY');
    expect(() => build({ DM_ENV: 'local', TWILIO_FROM: '' })).toThrow('TWILIO_FROM');
    expect(() => build({ DM_ENV: 'production' })).not.toThrow();
  });

  it('builds a provider that never sends when SMS_PROVIDER is none, in production too', async () => {
    const fetch = answer(200);
    const { providers, store } = build(
      { DM_ENV: 'production', SMS_PROVIDER: 'none', TWILIO_ACCOUNT_SID: '' },
      fetch,
    );
    await expect(providers.sms.send(sms)).resolves.toEqual({
      ok: false,
      error: { class: 'permanent', code: 'sms_not_configured' },
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(store.items).toHaveLength(0);
  });

  it('in staging reaches the real provider only for listed recipients', async () => {
    const fetch = answer(200, { id: 'x', sid: 'x' });
    const { store, providers } = build(
      {
        DM_ENV: 'staging',
        STAGING_MAIL_ALLOWLIST: ' Listed@Example.org , +359 000 000 901',
      },
      fetch,
    );
    await providers.email.send({ ...email, to: 'listed@example.org' });
    await providers.sms.send({ ...sms, to: '359000000901' });
    expect(fetch).toHaveBeenCalledTimes(2);
    await providers.email.send(email);
    await providers.sms.send(sms);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(store.items).toHaveLength(2);
  });

  it('in staging with an empty list reaches nobody', async () => {
    const fetch = answer(200);
    const { store, providers } = build({ DM_ENV: 'staging' }, fetch);
    await providers.email.send(email);
    expect(fetch).not.toHaveBeenCalled();
    expect(store.items).toHaveLength(1);
  });

  it('ignores the list locally', async () => {
    const fetch = answer(200, { id: 'x' });
    const { providers } = build({ DM_ENV: 'local', STAGING_MAIL_ALLOWLIST: '' }, fetch);
    await providers.email.send(email);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('needs a store for a sink', () => {
    expect(() =>
      createProviders(parseConfig({ DM_ENV: 'local', APP_ORIGINS: real.APP_ORIGINS }), {
        fetch: answer(200),
      }),
    ).toThrow('sink store');
  });
});
