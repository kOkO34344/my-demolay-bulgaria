/**
 * The auth hooks against a running full stack: GoTrue calls `send-email` and `send-sms`, and the
 * messages are in the sink in the member's language. Skipped unless DM_SLOT names a prepared, running
 * stack (`scripts/db-slot.sh up`, `reset`, `npm run stack:prepare`). Phone numbers are outside the
 * test-OTP pool, for which GoTrue sends nothing (verified fact 8). Every change of an account is
 * confirmed and put back, so the suites that follow on the same stack find the accounts as seeded.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { beforeAll, describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '../../..');
const slot = process.env.DM_SLOT ?? '';
const dir = path.join(root, '.db-slots', slot);
const read = (file: string) => readFileSync(file, 'utf8');
const envFile = (file: string): Record<string, string> =>
  Object.fromEntries(
    read(file)
      .split('\n')
      .map((line) => /^([A-Z0-9_]+)=(.*)$/.exec(line))
      .filter((match) => match !== null)
      .map((match) => [match[1] ?? '', (match[2] ?? '').replace(/^"(.*)"$/, '$1')]),
  );

const stack =
  slot && existsSync(path.join(dir, 'stack.env')) ? envFile(path.join(dir, 'stack.env')) : null;
const running =
  stack !== null &&
  (await fetch(`${stack.SUPABASE_URL}/functions/v1/health`).then(
    (response) => response.ok,
    () => false,
  ));

interface Message {
  id: number;
  channel: 'email' | 'sms';
  to: string;
  subject: string | null;
  text: string;
}

/** A number no fixture and no test-OTP entry has, new on each call, so an earlier run's hourly budget does not count. */
const freshPhone = () => `+35900000${String(1000 + Math.floor(Math.random() * 9000))}`;

describe.skipIf(!running)('auth hooks on a full stack', () => {
  const url = stack?.SUPABASE_URL ?? '';
  const anon = stack?.SUPABASE_ANON_KEY ?? '';
  let personas: Record<string, { id: string; email: string }>;
  let password: string;
  let token: string;

  beforeAll(() => {
    personas = JSON.parse(read(path.join(dir, 'personas.json'))) as typeof personas;
    password = (
      JSON.parse(read(path.join(root, 'supabase/fixtures/e2e-credentials.json'))) as {
        password: string;
      }
    ).password;
    token = envFile(path.join(root, 'supabase/functions/.env.example')).SINK_VIEW_TOKEN ?? '';
  });

  const emailOf = (key: string): string => personas[key]?.email ?? '';

  async function auth(route: string, method: string, body: unknown, jwt?: string) {
    const response = await fetch(`${url}/auth/v1/${route}`, {
      method,
      headers: {
        apikey: anon,
        'content-type': 'application/json',
        ...(jwt && { authorization: `Bearer ${jwt}` }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  async function signIn(key: string): Promise<string> {
    const { body } = await auth('token?grant_type=password', 'POST', {
      email: emailOf(key),
      password,
    });
    return body.access_token as string;
  }

  async function sink(to: string): Promise<Message[]> {
    const response = await fetch(
      `${url}/functions/v1/dev-sink?to=${encodeURIComponent(to)}&limit=100`,
      { headers: { 'x-dm-sink-token': token, apikey: anon } },
    );
    return ((await response.json()) as { items: Message[] }).items;
  }

  /** Sets an address or number back to the seeded one, as the service. */
  async function restore(key: string, fields: Record<string, unknown>) {
    const service = stack?.SUPABASE_SERVICE_ROLE_KEY ?? '';
    const answer = await fetch(`${url}/auth/v1/admin/users/${personas[key]?.id}`, {
      method: 'PUT',
      headers: {
        apikey: service,
        authorization: `Bearer ${service}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(fields),
    });
    expect(answer.status).toBe(200);
  }

  const codeOf = (item?: Message) => /(?<!\d)\d{6}(?!\d)/.exec(item?.text ?? '')?.[0] ?? '';

  /** The messages `action` added for `to`, after GoTrue answered. */
  async function added(to: string, action: () => ReturnType<typeof auth>) {
    const before = (await sink(to))[0]?.id ?? 0;
    const answer = await action();
    return { answer, messages: (await sink(to)).filter((item) => item.id > before) };
  }

  it.each([
    ['u-member', 'Нова парола'],
    ['u-parent', 'Reset your password'],
  ])('sends %s a recovery code in their language', async (key, subject) => {
    // GoTrue sends one mail per user and second, and `stack:check` has just asked for one.
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const { answer, messages } = await added(emailOf(key), () =>
      auth('recover', 'POST', { email: emailOf(key) }),
    );
    expect(answer.status).toBe(200);
    expect(messages.map((item) => item.subject)).toEqual([subject]);
    // The code in the sink is the one GoTrue accepts.
    const verified = await auth('verify', 'POST', {
      type: 'recovery',
      email: emailOf(key),
      token: codeOf(messages[0]),
    });
    expect(verified.status).toBe(200);
  });

  it('sends an email change one code to each address, never swapped', async () => {
    const next = `hooks-${Date.now()}@example.org`;
    const current = emailOf('x-adult-member');
    const jwt = await signIn('x-adult-member');
    const beforeNext = (await sink(next)).length;
    const { answer, messages } = await added(current, () =>
      auth('user', 'PUT', { email: next }, jwt),
    );
    expect(answer.status).toBe(200);
    const forNext = await sink(next);
    expect([messages.length, forNext.length - beforeNext]).toEqual([1, 1]);
    for (const [email, item] of [
      [current, messages[0]],
      [next, forNext[0]],
    ] as const) {
      const verified = await auth('verify', 'POST', {
        type: 'email_change',
        email,
        token: codeOf(item),
      });
      expect(verified.status).toBe(200);
    }
    await restore('x-adult-member', { email: current, email_confirm: true });
  });

  it.each([
    ['u-member', 'код за новия телефон'],
    ['u-parent', 'new phone code'],
  ])('sends %s the phone change code by SMS in their language', async (key, words) => {
    const phone = freshPhone();
    const jwt = await signIn(key);
    const { body: before } = await auth('user', 'GET', undefined, jwt);
    const { answer, messages } = await added(phone, () => auth('user', 'PUT', { phone }, jwt));
    // A spent hourly or daily budget of an earlier run answers with the hook's own key.
    if (answer.status === 429) {
      expect(answer.body.msg).toBe('edgeErrors.errors.smsBudget');
      return;
    }
    expect(answer.status).toBe(200);
    expect(messages.map((item) => item.channel)).toEqual(['sms']);
    expect(messages[0]?.text).toContain(words);
    const token = codeOf(messages[0]);
    const verified = await auth('verify', 'POST', { type: 'phone_change', phone, token });
    expect(verified.status).toBe(200);
    await restore(key, { phone: before.phone, phone_confirm: true });
  });

  it('refuses the fourth code to one number within the hour with the hook key', async () => {
    const phone = freshPhone();
    const answers: { status: number; body: Record<string, unknown> }[] = [];
    // Members no other suite signs in as: their unfinished change stays until the next reset.
    for (const key of ['u-s01', 'u-s02', 'u-s03', 'u-s05']) {
      answers.push(await auth('user', 'PUT', { phone }, await signIn(key)));
    }
    const last = answers.at(-1);
    expect(last?.status).toBe(429);
    expect(last?.body.msg).toBe('edgeErrors.errors.smsBudget');
  });
});
