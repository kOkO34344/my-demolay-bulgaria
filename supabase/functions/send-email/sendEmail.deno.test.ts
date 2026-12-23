import { assert, assertEquals, assertStringIncludes } from '@std/assert';

import { hmacSha256 } from '../_shared/core/hmac.ts';
import { createProviders } from '../_shared/core/providers/factory.ts';
import { MemorySinkStore } from '../_shared/core/sinkStore.ts';
import emailChange from './fixtures/email-change.json' with { type: 'json' };
import reauthentication from './fixtures/reauthentication.json' with { type: 'json' };
import recovery from './fixtures/recovery.json' with { type: 'json' };
import { sendEmailHandler, type HookDeps } from './handler.ts';
import { EMAIL_CODE_MINUTES } from './render.ts';

const KEY = 'test-email-hook-key';
const NOW = new Date('2026-12-22T19:26:30Z');
const env = {
  DM_ENV: 'local',
  APP_ORIGINS: 'http://localhost:5009',
  CODE_HMAC_PEPPER: 'test-pepper',
  SEND_EMAIL_HOOK_SECRET: `v1,whsec_${btoa(KEY)}`,
  EMAIL_DAILY_MAX: '90',
};

interface Options {
  env?: Record<string, string>;
  language?: string;
  /** Hits each counter already has, as outbox and system mail would leave them. */
  spent?: Record<string, number>;
  fail?: boolean;
}

function setup(options: Options = {}) {
  const sink = new MemorySinkStore();
  const logs: string[] = [];
  const hits = new Map<string, number>(Object.entries(options.spent ?? {}));
  const takes: string[] = [];
  const keys: string[] = [];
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
      return {
        ...providers,
        email: {
          send: (message) => {
            keys.push(message.idempotencyKey);
            return options.fail
              ? Promise.resolve({ ok: false, error: { class: 'transient', code: 'network' } })
              : providers.email.send(message);
          },
        },
      };
    },
  };
  return { handler: sendEmailHandler({ ...env, ...options.env }, deps), sink, logs, takes, keys };
}

async function call(
  payload: unknown,
  { id = 'msg_1', key = KEY, at = NOW, body = JSON.stringify(payload) } = {},
) {
  const timestamp = String(Math.floor(at.getTime() / 1000));
  const mac = await hmacSha256(key, `${id}.${timestamp}.${JSON.stringify(payload)}`);
  return new Request('http://localhost/send-email', {
    method: 'POST',
    headers: {
      'webhook-id': id,
      'webhook-timestamp': timestamp,
      'webhook-signature': `v1,${btoa(String.fromCharCode(...mac))}`,
    },
    body,
  });
}

const email = recovery.user.email;

Deno.test('recovery: the code goes to the account, in Bulgarian by default', async () => {
  const { handler, sink, takes, keys } = setup();
  const response = await handler(await call(recovery));
  assertEquals([response.status, await response.json()], [200, {}]);
  assertEquals(sink.items.length, 1);
  const [mail] = sink.items;
  assertEquals(mail?.to, email);
  assertEquals(mail?.subject, 'Нова парола');
  assertStringIncludes(mail?.text ?? '', recovery.email_data.token);
  assertStringIncludes(mail?.text ?? '', `${EMAIL_CODE_MINUTES} минути`);
  assert(!/https?:\/\//.test(mail?.text ?? ''), 'a code, never a link');
  // Hook mail takes the shared total only.
  assertEquals(takes, ['email_day_total']);
  assertEquals(keys, ['hook:msg_1']);
});

Deno.test('an email change sends each address its own code, in English', async () => {
  const { handler, sink, takes, keys } = setup({ language: 'en' });
  assertEquals(await (await handler(await call(emailChange))).json(), {});
  const { user, email_data: data } = emailChange;
  const current = sink.items.find((item) => item.to === user.email);
  const next = sink.items.find((item) => item.to === user.new_email);
  assertEquals(sink.items.length, 2);
  assertEquals(current?.subject, 'Confirm the change of your email address');
  assertStringIncludes(current?.text ?? '', data.token);
  assert(!current?.text.includes(data.token_new));
  assertEquals(next?.subject, 'Confirm your new email address');
  assertStringIncludes(next?.text ?? '', data.token_new);
  assert(!next?.text.includes(data.token));
  assertEquals(takes, ['email_day_total', 'email_day_total']);
  assertEquals(keys.sort(), [
    'hook:msg_1:auth.emailChange.current',
    'hook:msg_1:auth.emailChange.new',
  ]);
});

Deno.test('reauthentication: the nonce code goes to the account', async () => {
  const { handler, sink } = setup({ language: 'en' });
  assertEquals(await (await handler(await call(reauthentication))).json(), {});
  assertEquals(sink.items[0]?.to, reauthentication.user.email);
  assertEquals(sink.items[0]?.subject, 'Confirm it is you');
  assertStringIncludes(sink.items[0]?.text ?? '', reauthentication.email_data.token);
});

Deno.test('a one-time sign-in code is neither sent nor counted', async () => {
  const { handler, sink, takes, logs } = setup();
  const payload = {
    ...recovery,
    email_data: { ...recovery.email_data, email_action_type: 'magiclink' },
  };
  const response = await handler(await call(payload));
  assertEquals([response.status, await response.json()], [200, {}]);
  assertEquals([sink.items.length, takes.length], [0, 0]);
  const output = logs.join('\n');
  assertStringIncludes(output, 'unused_code_ignored');
  assert(!output.includes(email) && !output.includes(recovery.email_data.token));
});

Deno.test('a repeated call keeps its idempotency key', async () => {
  const { handler, keys } = setup();
  await handler(await call(recovery));
  await handler(await call(recovery));
  assertEquals(keys, ['hook:msg_1', 'hook:msg_1']);
});

Deno.test('a bad signature, a changed body or an old timestamp answers 401', async () => {
  const { handler, sink, takes } = setup();
  for (const request of [
    await call(recovery, { key: 'another-key' }),
    await call(recovery, { body: JSON.stringify({ ...recovery, x: 1 }) }),
    await call(recovery, { at: new Date(NOW.getTime() - 301_000) }),
    new Request('http://localhost/send-email', { method: 'POST', body: '{}' }),
  ]) {
    const response = await handler(request);
    assertEquals(response.status, 401);
    assertEquals(await response.json(), {
      error: { http_code: 401, message: 'edgeErrors.errors.unauthorized' },
    });
  }
  assertEquals([sink.items.length, takes.length], [0, 0]);
});

Deno.test('a spent daily total refuses the hook and sends nothing', async () => {
  // 50 notification mails and 40 system mails have used the whole day.
  for (const [payload, spent] of [
    [recovery, 90],
    [emailChange, 89],
  ] as const) {
    const { handler, sink } = setup({ spent: { email_day_total: spent } });
    const response = await handler(await call(payload));
    assertEquals(await response.json(), {
      error: { http_code: 503, message: 'edgeErrors.errors.rateLimited' },
    });
    assertEquals(sink.items.length, 0);
  }
});

Deno.test(
  'a provider failure or a broken setup is deliveryFailed and logs nothing personal',
  async () => {
    const cases: Options[] = [
      { fail: true },
      { env: { CODE_HMAC_PEPPER: '' } },
      { env: { DM_ENV: 'production' } },
    ];
    for (const options of cases) {
      const { handler, logs } = setup(options);
      const response = await handler(await call(emailChange));
      assertEquals(await response.json(), {
        error: { http_code: 503, message: 'edgeErrors.errors.deliveryFailed' },
      });
      const output = logs.join('\n');
      for (const secret of [
        emailChange.user.email,
        emailChange.user.new_email,
        emailChange.email_data.token,
        emailChange.email_data.token_new,
      ]) {
        assert(!output.includes(secret), 'logged personal data');
      }
    }
  },
);

Deno.test('the code lifetime in the text is the one GoTrue is configured with', async () => {
  const config = await Deno.readTextFile(new URL('../../config.jsonc', import.meta.url));
  const seconds = Number(/"otp_expiry":\s*(\d+)/.exec(config)?.[1]);
  assertEquals(EMAIL_CODE_MINUTES * 60, seconds);
});
