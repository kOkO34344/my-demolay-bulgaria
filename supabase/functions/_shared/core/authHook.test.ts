import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  HookRefusal,
  memberLanguage,
  readHook,
  runHook,
  takeBudget,
  type Rpc,
} from './authHook.ts';
import { counterKey, hmacSha256 } from './hmac.ts';
import { createLogger } from './log.ts';

const key = new TextEncoder().encode('test-key');
const secret = `v1,whsec_${btoa('test-key')}`;
const now = () => new Date('2026-12-22T12:00:00Z');
const stamp = String(now().getTime() / 1000);
const schema = z.object({ a: z.number() });
const quiet = createLogger({}, () => {});

async function headers(body: string, timestamp = stamp) {
  const mac = await hmacSha256(key, `msg_1.${timestamp}.${body}`);
  return new Headers({
    'webhook-id': 'msg_1',
    'webhook-timestamp': timestamp,
    'webhook-signature': `v1,${btoa(String.fromCharCode(...mac))}`,
  });
}

const read = async (body: string, sent: Headers) =>
  readHook({ secret, headers: sent, body, schema, now });

describe('readHook', () => {
  it('returns the id and the payload of a signed call', async () => {
    expect(await read('{"a":1}', await headers('{"a":1}'))).toEqual({
      id: 'msg_1',
      payload: { a: 1 },
    });
  });

  it('refuses a changed body, a replay after five minutes and no signature with 401', async () => {
    const old = String(now().getTime() / 1000 - 301);
    const calls: [string, Headers][] = [
      ['{"a":2}', await headers('{"a":1}')],
      ['{"a":1}', await headers('{"a":1}', old)],
      ['{"a":1}', new Headers()],
    ];
    for (const [body, sent] of calls) {
      await expect(read(body, sent)).rejects.toMatchObject({ httpCode: 401, status: 401 });
    }
  });

  it('refuses a signed body that is not the payload, and a missing secret is a failure', async () => {
    for (const body of ['nope', '{"a":"x"}']) {
      await expect(read(body, await headers(body))).rejects.toMatchObject({ httpCode: 422 });
    }
    await expect(
      readHook({ secret: undefined, headers: new Headers(), body: '', schema, now }),
    ).rejects.not.toBeInstanceOf(HookRefusal);
  });
});

describe('runHook', () => {
  it('answers {} or the error shape, and an unexpected error says nothing about itself', async () => {
    const ok = await runHook(quiet, async () => {});
    expect([ok.status, await ok.json()]).toEqual([200, {}]);
    const refused = await runHook(quiet, () => Promise.reject(new HookRefusal(429, 'a.b')));
    expect([refused.status, await refused.json()]).toEqual([
      200,
      { error: { http_code: 429, message: 'a.b' } },
    ]);
    const broken = await runHook(quiet, () => Promise.reject(new Error('someone@example.org')));
    expect(await broken.json()).toEqual({
      error: { http_code: 503, message: 'edgeErrors.errors.deliveryFailed' },
    });
  });
});

describe('the database calls', () => {
  it('takes a budget with a keyed subject and fails closed on an error', async () => {
    const calls: unknown[] = [];
    const rpc: Rpc = (name, args) => {
      calls.push([name, args]);
      return Promise.resolve({ data: { allowed: true }, error: null });
    };
    const budget = {
      kind: 'sms_number',
      subject: '+359000000900',
      max: 3,
      unit: 'hour' as const,
    };
    expect(await takeBudget(rpc, 'pepper', budget)).toBe(true);
    expect(calls).toEqual([
      [
        'service_counter_take',
        {
          p_kind: 'sms_number',
          p_subject: await counterKey('pepper', 'sms_number', '+359000000900'),
          p_max: 3,
          p_unit: 'hour',
        },
      ],
    ]);
    await expect(
      takeBudget(() => Promise.resolve({ data: null, error: {} }), 'pepper', budget),
    ).rejects.toThrow();
  });

  it('reads the language and falls back to Bulgarian', async () => {
    const answer =
      (data: unknown, error: unknown = null): Rpc =>
      () =>
        Promise.resolve({ data, error });
    expect(await memberLanguage(answer('en'), 'id', quiet)).toBe('en');
    expect(await memberLanguage(answer('en', {}), 'id', quiet)).toBe('bg');
    expect(await memberLanguage(() => Promise.reject(new Error('down')), 'id', quiet)).toBe('bg');
  });
});
