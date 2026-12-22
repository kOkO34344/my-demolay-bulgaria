import { assert, assertEquals, assertStringIncludes } from '@std/assert';

import { hmacSha256 } from '../_shared/core/hmac.ts';
import { createProviders } from '../_shared/core/providers/factory.ts';
import { MemorySinkStore } from '../_shared/core/sinkStore.ts';
import phoneChange from './fixtures/phone-change.json' with { type: 'json' };
import { sendSmsHandler, type HookDeps } from './handler.ts';

const KEY = 'test-sms-hook-key';
const NOW = new Date('2026-12-22T19:26:30Z');
const env = {
  DM_ENV: 'local',
  APP_ORIGINS: 'http://localhost:5009',
  CODE_HMAC_PEPPER: 'test-pepper',
  SEND_SMS_HOOK_SECRET: `v1,whsec_${btoa(KEY)}`,
};

interface Options {
  env?: Record<string, string>;
  language?: string;
  spent?: Record<string, number>;
  fail?: boolean;
}

function setup(options: Options = {}) {
  const sink = new MemorySinkStore();
  const logs: string[] = [];
  const hits = new Map<string, number>(Object.entries(options.spent ?? {}));
  const takes: string[] = [];
  const deps: HookDeps = {
    now: () => NOW,
    write: (line) => logs.push(line),
    rpc: (name, args) => {
      if (name === 'service_member_language') {
        return Promise.resolve({ data: options.language ?? 'bg', error: null });
      }
      const kind = args.p_kind as string;
      takes.push(kind);
      const current = hits.get(kind) ?? 0;
      const allowed = current < (args.p_max as number);
      if (allowed) hits.set(kind, current + 1);
      return Promise.resolve({ data: { allowed }, error: null });
    },
    providers: (config) => {
      const providers = createProviders(config, {
        fetch: () => Promise.reject(new Error('no network')),
        sinkStore: sink,
      });
      if (!options.fail) return providers;
      return {
        ...providers,
        sms: {
          send: () =>
            Promise.resolve({ ok: false, error: { class: 'transient', code: 'network' } }),
        },
      };
    },
  };
  return { handler: sendSmsHandler({ ...env, ...options.env }, deps), sink, logs, takes };
}

async function call(payload: unknown, key = KEY) {
  const body = JSON.stringify(payload);
  const timestamp = String(Math.floor(NOW.getTime() / 1000));
  const mac = await hmacSha256(key, `msg_1.${timestamp}.${body}`);
  return new Request('http://localhost/send-sms', {
    method: 'POST',
    headers: {
      'webhook-id': 'msg_1',
      'webhook-timestamp': timestamp,
      'webhook-signature': `v1,${btoa(String.fromCharCode(...mac))}`,
    },
    body,
  });
}

const { sms } = phoneChange;
const refused = (http_code: number, message: string) => ({
  error: { http_code, message: `edgeErrors.errors.${message}` },
});

Deno.test('the phone change code goes to the new number in the member language', async () => {
  for (const [language, words] of [
    ['bg', 'код за новия телефон'],
    ['en', 'new phone code'],
  ] as const) {
    const { handler, sink, takes } = setup({ language });
    const response = await handler(await call(phoneChange));
    assertEquals([response.status, await response.json()], [200, {}]);
    assertEquals(sink.items.length, 1);
    assertEquals(sink.items[0]?.to, sms.phone);
    assertEquals(sink.items[0]?.meta.idempotencyKey, 'hook:msg_1');
    const text = sink.items[0]?.text ?? '';
    assertStringIncludes(text, words);
    assertStringIncludes(text, sms.otp);
    assertStringIncludes(text, '30');
    assert(text.length <= 70);
    assertEquals(takes, ['sms_number', 'sms_day_account']);
  }
});

Deno.test('a spent anonymous signup budget leaves the account budget usable', async () => {
  const { handler, sink } = setup({ spent: { sms_day_signup: 1000 } });
  assertEquals(await (await handler(await call(phoneChange))).json(), {});
  assertEquals(sink.items.length, 1);
});

Deno.test('the number limit, the account budget and the kill switch send nothing', async () => {
  const cases: [Options, string[]][] = [
    [{ spent: { sms_number: 3 } }, ['sms_number']],
    [{ spent: { sms_day_account: 20 } }, ['sms_number', 'sms_day_account']],
    [{ env: { SMS_ENABLED: 'false' } }, []],
  ];
  for (const [options, takes] of cases) {
    const run = setup(options);
    const response = await run.handler(await call(phoneChange));
    assertEquals(await response.json(), refused(429, 'smsBudget'));
    assertEquals([run.sink.items.length, run.takes], [0, takes]);
  }
});

Deno.test('a provider failure is deliveryFailed and no number or code is logged', async () => {
  const { handler, logs } = setup({ fail: true });
  const response = await handler(await call(phoneChange));
  assertEquals(await response.json(), refused(503, 'deliveryFailed'));
  const output = logs.join('\n');
  assert(!output.includes(sms.phone) && !output.includes(sms.otp));
});

Deno.test('a code for anything but a new number is neither sent nor counted', async () => {
  const { user } = phoneChange;
  for (const changed of [
    // A one-time sign-in code: the current number, with or without a pending change.
    { user: { ...user, new_phone: undefined }, sms: { ...sms, phone: '359000000215' } },
    { user: { ...user, new_phone: '' }, sms },
    { user, sms: { ...sms, phone: '359000000215' } },
  ]) {
    const { handler, sink, takes, logs } = setup();
    const response = await handler(await call({ ...phoneChange, ...changed }));
    assertEquals([response.status, await response.json()], [200, {}]);
    assertEquals([sink.items.length, takes.length], [0, 0]);
    const output = logs.join('\n');
    assertStringIncludes(output, 'unused_code_ignored');
    assert(!output.includes('359000000') && !output.includes(sms.otp));
  }
});

Deno.test('the plus of either number does not matter', async () => {
  const { handler, sink } = setup();
  const user = { ...phoneChange.user, new_phone: `+${sms.phone}` };
  await handler(await call({ ...phoneChange, user }));
  assertEquals(sink.items[0]?.to, sms.phone);
});

Deno.test('a wrong signature answers 401 and takes nothing', async () => {
  const { handler, sink, takes } = setup();
  const response = await handler(await call(phoneChange, 'another-key'));
  assertEquals(response.status, 401);
  assertEquals(await response.json(), refused(401, 'unauthorized'));
  assertEquals([sink.items.length, takes.length], [0, 0]);
});
