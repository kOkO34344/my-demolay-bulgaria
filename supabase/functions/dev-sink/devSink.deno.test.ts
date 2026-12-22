import { assertEquals } from '@std/assert';

import { devSinkResponseSchema } from '../../contracts/functions.ts';
import { MemorySinkStore } from '../_shared/core/sinkStore.ts';
import { devSinkHandler } from './handler.ts';

const env = {
  DM_ENV: 'local',
  APP_ORIGINS: 'http://localhost:5009',
  SINK_VIEW_TOKEN: 'test-sink-token',
};

async function store() {
  const sink = new MemorySinkStore();
  await sink.put({ channel: 'email', to: 'a@example.org', subject: 's', text: '1', meta: {} });
  await sink.put({ channel: 'sms', to: '359000000900', subject: null, text: '2', meta: {} });
  for (let i = 0; i < 120; i += 1) {
    await sink.put({ channel: 'email', to: 'b@example.org', subject: 's', text: '3', meta: {} });
  }
  return sink;
}

async function call(
  query = '',
  { token = 'test-sink-token' as string | null, environment = env, method = 'GET' } = {},
) {
  const sink = await store();
  const handler = devSinkHandler(
    environment,
    () => sink,
    () => {},
  );
  return handler(
    new Request(`http://localhost/dev-sink${query}`, {
      method,
      headers: token === null ? {} : { 'x-dm-sink-token': token },
    }),
  );
}

Deno.test('a missing or wrong token is refused', async () => {
  for (const token of [null, 'wrong', 'test-sink-token-x']) {
    const response = await call('', { token });
    assertEquals(response.status, 401);
    assertEquals((await response.json()).error.key, 'edgeErrors.errors.unauthorized');
  }
  const unset = await call('', { environment: { ...env, SINK_VIEW_TOKEN: '' } });
  assertEquals(unset.status, 401);
});

Deno.test('production answers 404 even with the token', async () => {
  for (const DM_ENV of ['production', 'other']) {
    assertEquals((await call('', { environment: { ...env, DM_ENV } })).status, 404);
  }
});

Deno.test('lists newest first, filtered by a normalised recipient', async () => {
  const response = await call('?to=%2B359%20000%20000%20900');
  const body = devSinkResponseSchema.parse(await response.json());
  assertEquals(
    body.items.map((item) => item.text),
    ['2'],
  );
  const mail = devSinkResponseSchema.parse(await (await call('?to=A@Example.org')).json());
  assertEquals(
    mail.items.map((item) => item.text),
    ['1'],
  );
});

Deno.test('the limit is capped at 100 and bad queries are refused', async () => {
  assertEquals((await (await call('?limit=5000')).json()).items.length, 100);
  assertEquals((await (await call()).json()).items.length, 50);
  assertEquals((await call('?limit=0')).status, 422);
  assertEquals((await call('?unknown=1')).status, 422);
  assertEquals((await call('', { method: 'POST' })).status, 422);
});
