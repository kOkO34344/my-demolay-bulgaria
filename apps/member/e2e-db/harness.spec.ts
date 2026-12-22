import { createClient } from '@supabase/supabase-js';
import { expect, test } from '@playwright/test';
import { AUTH_STORAGE_KEY } from '../src/data/supabase/constants';
import { personaClient } from '../src/test/stack/client';
import { collectConsoleProblems } from './support/console';
import { installFunctionFake } from './support/functions';
import { codeIn, mailbox } from './support/mail';
import { persona, personaKeys } from './support/personas';
import { signInAs } from './support/session';
import { stackEnv } from './support/stack';
import { nextTestPhone, uniqueName } from './support/data';

/**
 * Harness self-test: Playwright API tests and Node clients against the local stack. The only browser pages are
 * about:blank and a static file, so the app itself is not needed.
 */

test('every active persona obtains a session and a locked one is refused', async () => {
  const keys = personaKeys();
  expect(keys.length).toBeGreaterThanOrEqual(30);
  for (const key of keys) {
    const record = persona(key);
    if (record.status === 'active') {
      const client = await personaClient(key);
      const { data } = await client.auth.getSession();
      expect(data.session?.user.id, key).toBe(record.id);
    }
  }
  await expect(personaClient('x-locked-pending')).rejects.toMatchObject({
    status: 403,
    message: 'account_pending',
  });
  await expect(personaClient('x-locked-suspended')).rejects.toMatchObject({
    message: 'account_suspended',
  });
});

test('my_subject returns the signed-in persona', async () => {
  const client = await personaClient('u-member');
  const result = await client.rpc('my_subject');
  expect(result.error).toBeNull();
  expect((result.data as { userId: string }).userId).toBe(persona('u-member').id);
});

test('signInAs puts the session into localStorage under the app storage key', async ({ page }) => {
  await signInAs(page, 'u-member');
  await page.goto('/manifest.webmanifest');
  const stored = await page.evaluate((key) => window.localStorage.getItem(key), AUTH_STORAGE_KEY);
  expect(stored).not.toBeNull();
  const session = JSON.parse(stored ?? '{}') as { access_token: string; user: { id: string } };
  expect(session.user.id).toBe(persona('u-member').id);
  expect(session.access_token.split('.')).toHaveLength(3);
});

test('signInAs with remember false uses sessionStorage', async ({ page }) => {
  await signInAs(page, 'u-parent', { remember: false });
  await page.goto('/manifest.webmanifest');
  const [local, session] = await page.evaluate(
    (key) => [window.localStorage.getItem(key), window.sessionStorage.getItem(key)],
    AUTH_STORAGE_KEY,
  );
  expect(local).toBeNull();
  expect(session).not.toBeNull();
});

test('a password reset mail arrives with a 6-digit code', async () => {
  const email = persona('u-parent').email;
  const env = stackEnv();
  const anon = createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const known = new Set((await mailbox.list(email)).map((m) => m.ID));
  const { error } = await anon.auth.resetPasswordForEmail(email);
  expect(error).toBeNull();
  const mail = await mailbox.waitForMail({ to: email, ignore: known });
  expect(codeIn(mail)).toMatch(/^[0-9]{6}$/);
  // One language: the member's (u-parent reads English).
  expect(mail.Text).toContain('60 minutes');
  expect(mail.Text).not.toContain('минути');
});

test('console problems are collected and unique names differ', async ({ page }) => {
  const problems = collectConsoleProblems(page);
  await page.goto('about:blank');
  await page.evaluate(() => console.error('boom'));
  expect(problems).toEqual(['error: boom']);
  expect(uniqueName('x')).not.toBe(uniqueName('x'));
});

test('nextTestPhone draws numbers of the pool', async () => {
  const first = await nextTestPhone();
  const second = await nextTestPhone();
  expect(first.phone).toMatch(/^\+3590000009[0-9]{2}$/);
  expect(first.code).toMatch(/^[0-9]{6}$/);
  expect(second.phone).not.toBe(first.phone);
});

test('installFunctionFake answers a cross-origin fetch with CORS headers', async ({
  page,
  context,
}) => {
  await installFunctionFake(context, 'echo', (body, admin) => ({
    echoed: body,
    hasAdmin: typeof admin.rpc === 'function',
  }));
  await page.goto('about:blank');
  const origin = new URL(stackEnv().SUPABASE_URL).origin;
  const result = await page.evaluate(async (url) => {
    const response = await fetch(`${url}/functions/v1/echo`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer x', apikey: 'y' },
      body: JSON.stringify({ hello: 'world' }),
    });
    return { status: response.status, body: (await response.json()) as unknown };
  }, origin);
  expect(result.status).toBe(200);
  expect(result.body).toEqual({ echoed: { hello: 'world' }, hasAdmin: true });
});
