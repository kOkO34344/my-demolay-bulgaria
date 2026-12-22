import { assertEquals, assertRejects, assertThrows } from '@std/assert';

import { EdgeError } from '../core/errors.ts';
import {
  clientIp,
  requireCronKey,
  requireSinkToken,
  requireUser,
  serviceClient,
  userClient,
} from './clients.ts';

const request = (headers: Record<string, string>) =>
  new Request('https://fn.example.org', { headers });

Deno.test('clientIp reads only the configured header', () => {
  const env = { CLIENT_IP_HEADER: 'x-real-ip' };
  const forged = request({ 'x-forwarded-for': '203.0.113.9', 'x-real-ip': '192.0.2.1' });
  assertEquals(clientIp(forged, env), '192.0.2.1');
  assertEquals(clientIp(request({ 'x-forwarded-for': '203.0.113.9' }), env), null);
  assertEquals(clientIp(request({ 'cf-connecting-ip': '192.0.2.2' }), {}), '192.0.2.2');
  assertEquals(clientIp(request({ 'x-real-ip': 'not an address' }), env), null);
  assertEquals(clientIp(request({}), env), null);
  // As a list, only the hop the gateway appended counts.
  assertEquals(
    clientIp(request({ 'x-forwarded-for': '203.0.113.9, 192.0.2.3' }), {
      CLIENT_IP_HEADER: 'x-forwarded-for',
    }),
    '192.0.2.3',
  );
});

Deno.test('requireUser returns the verified person and refuses the rest', async () => {
  const claims = { sub: 'user-1', role: 'authenticated' };
  const verify = (jwt: string) => Promise.resolve(jwt === 'good' ? claims : null);
  assertEquals(await requireUser(request({ authorization: 'Bearer good' }), verify), {
    userId: 'user-1',
    jwt: 'good',
  });
  for (const headers of <Record<string, string>[]>[{}, { authorization: 'Bearer bad' }]) {
    await assertRejects(() => requireUser(request(headers), verify), EdgeError);
  }
  await assertRejects(
    () =>
      requireUser(request({ authorization: 'Bearer anon' }), () =>
        Promise.resolve({ role: 'anon' }),
      ),
    EdgeError,
  );
  await assertRejects(
    () =>
      requireUser(request({ authorization: 'Bearer x' }), () => Promise.reject(new Error('jwks'))),
    EdgeError,
  );
});

Deno.test('the scheduler key works only where it is allowed', () => {
  const config = { CRON_SECRET: 'cron', SCHEDULER_KEY: 'scheduler' };
  requireCronKey(request({ 'x-dm-cron-key': 'cron' }), config);
  requireCronKey(request({ 'x-dm-cron-key': 'scheduler' }), config, { allowScheduler: true });
  assertThrows(() => requireCronKey(request({ 'x-dm-cron-key': 'scheduler' }), config), EdgeError);
  assertThrows(() => requireCronKey(request({ 'x-dm-cron-key': 'other' }), config), EdgeError);
  assertThrows(() => requireCronKey(request({}), config), EdgeError);
  assertThrows(
    () =>
      requireCronKey(request({ 'x-dm-cron-key': '' }), {
        CRON_SECRET: undefined,
        SCHEDULER_KEY: undefined,
      }),
    EdgeError,
  );
});

Deno.test('the sink token must match', () => {
  requireSinkToken(request({ 'x-dm-sink-token': 't' }), { SINK_VIEW_TOKEN: 't' });
  assertThrows(() => requireSinkToken(request({}), { SINK_VIEW_TOKEN: undefined }), EdgeError);
});

Deno.test('a client without its URL or key is not configured', () => {
  assertThrows(() => serviceClient({}), EdgeError);
  assertThrows(() => serviceClient({ SUPABASE_URL: 'http://localhost:1' }), EdgeError);
  assertThrows(() => userClient(request({}), {}), EdgeError);
  serviceClient({
    SUPABASE_URL: 'http://localhost:1',
    SUPABASE_SECRET_KEYS: '{"default":"fake"}',
  });
});
