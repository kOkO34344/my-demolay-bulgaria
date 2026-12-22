/**
 * The auth hooks against a running full stack: GoTrue calls `send-email` and `send-sms`, and the
 * messages are in the sink in the member's language. Skipped unless DM_SLOT names a prepared, running
 * stack (`scripts/db-slot.sh up`, `reset`, `npm run stack:prepare`). Phone numbers are outside the
 * test-OTP pool, for which GoTrue sends nothing (verified fact 8). Every change of an account is
 * confirmed and put back, so the suites that follow on the same stack find the accounts as seeded.
 */
import { beforeAll, describe, expect, it } from 'vitest';

import {
  anonKey as anon,
  codeOf,
  persona,
  resetLimits,
  running,
  serviceKey,
  sink,
  tokenOf,
  url,
} from '../../tools/functions-stack';

/** A number no fixture and no test-OTP entry has, new on each call, so an earlier run's hourly budget does not count. */
const freshPhone = () => `+35900000${String(1000 + Math.floor(Math.random() * 9000))}`;

describe.skipIf(!running)('auth hooks on a full stack', () => {
  // An earlier run must not have used up the day's budgets.
  beforeAll(resetLimits);

  const emailOf = (key: string): string => persona(key).email;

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

  /** Sets an address or number back to the seeded one, as the service. */
  async function restore(key: string, fields: Record<string, unknown>) {
    const answer = await fetch(`${url}/auth/v1/admin/users/${persona(key).id}`, {
      method: 'PUT',
      headers: {
        apikey: serviceKey,
        authorization: `Bearer ${serviceKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(fields),
    });
    expect(answer.status).toBe(200);
  }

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
    const jwt = await tokenOf('x-adult-member');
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
    const jwt = await tokenOf(key);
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
      answers.push(await auth('user', 'PUT', { phone }, await tokenOf(key)));
    }
    const last = answers.at(-1);
    expect(last?.status).toBe(429);
    expect(last?.body.msg).toBe('edgeErrors.errors.smsBudget');
  });
});
