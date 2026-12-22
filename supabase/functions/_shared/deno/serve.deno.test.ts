import { assertEquals, assertExists } from '@std/assert';
import { z } from 'zod';

import { handle } from './serve.ts';

const origins = ['https://app.example.org'];
const schema = z.strictObject({ email: z.string(), code: z.string() });

function subject(fn: (body: unknown) => unknown = () => ({ ok: true })) {
  const lines: string[] = [];
  const handler = handle(
    { name: 'test', methods: ['POST'], origins, schema, write: (line) => lines.push(line) },
    async ({ body, log }) => {
      log.info('received', { ...body, phone: '+359000000900' });
      return await fn(body);
    },
  );
  return { handler, lines };
}

const post = (body: string, headers: Record<string, string> = {}) =>
  new Request('https://fn.example.org/test?token=tok-query-secret', {
    method: 'POST',
    body,
    headers: { authorization: 'Bearer jwt-header-secret', ...headers },
  });

const valid = JSON.stringify({ email: 'someone@example.org', code: '123456' });

Deno.test('answers JSON with a request id and CORS headers', async () => {
  const { handler } = subject();
  const response = await handler(post(valid, { origin: origins[0]! }));
  assertEquals(response.status, 200);
  assertEquals(await response.json(), { ok: true });
  assertExists(response.headers.get('x-request-id'));
  assertEquals(response.headers.get('access-control-allow-origin'), origins[0]);
  assertEquals(response.headers.get('vary'), 'Origin');
});

Deno.test('preflight is answered for listed origins only', async () => {
  const { handler } = subject();
  const options = (origin: string) =>
    new Request('https://fn.example.org/test', { method: 'OPTIONS', headers: { origin } });
  assertEquals((await handler(options(origins[0]!))).status, 204);
  assertEquals((await handler(options('https://evil.example'))).status, 403);
});

Deno.test('a bad method, body or size gets the envelope', async () => {
  const { handler } = subject();
  const get = await handler(new Request('https://fn.example.org/test'));
  assertEquals(get.status, 422);
  for (const body of ['not json', '{"email":1}', '{"email":"a","code":"b","extra":1}']) {
    const response = await handler(post(body));
    assertEquals(response.status, 422);
    assertEquals((await response.json()).error.key, 'edgeErrors.errors.invalidRequest');
  }
  const large = await handler(post(JSON.stringify({ email: 'a'.repeat(70_000), code: 'b' })));
  assertEquals(large.status, 413);
  await large.body?.cancel();
});

Deno.test(
  'a thrown error never shows its text, and database errors keep their status',
  async () => {
    const crash = await subject(() => {
      throw new Error('someone@example.org failed');
    }).handler(post(valid));
    assertEquals(await crash.json(), {
      error: { status: 500, key: 'edgeErrors.errors.serverError' },
    });
    const sql = await subject(() => {
      throw { code: 'PT403', message: 'dbCore.errors.forbidden' };
    }).handler(post(valid));
    assertEquals(sql.status, 403);
    await sql.body?.cancel();
  },
);

Deno.test('no address, phone, code, token or password reaches the log', async () => {
  const secrets = [
    'someone@example.org',
    '123456',
    '359000000900',
    'jwt-header-secret',
    'tok-query-secret',
    'hunter2-password',
  ];
  const { handler, lines } = subject(() => {
    throw new Error('someone@example.org 123456 hunter2-password');
  });
  await (await handler(post(valid))).body?.cancel();
  await (await handler(post(JSON.stringify({ password: 'hunter2-password' })))).body?.cancel();
  assertEquals(lines.length > 2, true);
  for (const secret of secrets) {
    assertEquals(lines.join('\n').includes(secret), false, secret);
  }
});
