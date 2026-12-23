import { assert, assertEquals } from '@std/assert';

import { invitationEmailResponseSchema } from '../../contracts/functions.ts';
import { createProviders } from '../_shared/core/providers/factory.ts';
import type { RpcClient } from '../_shared/core/signupCounters.ts';
import { MemorySinkStore } from '../_shared/core/sinkStore.ts';
import { invitationEmailHandler } from './flow.ts';

const ENV = {
  DM_ENV: 'local',
  APP_ORIGINS: 'http://localhost:5010,http://127.0.0.1:5010',
  CODE_HMAC_PEPPER: 'test-pepper',
};
const NOW = Date.parse('2027-01-05T10:00:00Z');
const ID = '22222222-2222-4222-8222-222222222222';
const INVITER = '33333333-3333-4333-8333-333333333333';
const CHAIRMAN = '44444444-4444-4444-8444-444444444444';
const TOKEN = 'abcdef0123456789abcdef0123456789';

const invitation = {
  id: ID,
  email: 'invitee@example.org',
  invitedBy: INVITER,
  chapterId: 'c0a00000-0000-4000-8000-000000000001',
  chapterName: { en: 'Sofia Chapter', bg: 'Капитул София' },
  inviterName: { en: 'Ivan Petrov', bg: 'Иван Петров' },
  status: 'pending',
  expiresAt: '2027-01-19T10:00:00Z',
  tokenOk: true,
};

interface Options {
  env?: Record<string, string>;
  refuse?: string[];
  found?: Partial<typeof invitation> | null;
  /** What `invitation_list` answers the caller: ids, or an SQL refusal. */
  list?: string[] | 'forbidden';
  emailFails?: boolean;
}

function world(options: Options = {}) {
  const calls: { fn: string; args: Record<string, unknown>; as: string }[] = [];
  const sink = new MemorySinkStore();
  const taken = new Set<string>();
  const lines: string[] = [];
  const ok = (data: unknown) => Promise.resolve({ data, error: null });

  const service: RpcClient = {
    rpc(fn, args) {
      calls.push({ fn, args, as: 'service' });
      if (fn === 'service_counter_release') {
        taken.delete(args.p_subject as string);
        return ok(null);
      }
      if (fn === 'service_counter_take') {
        if (args.p_kind === 'invite_token') {
          const allowed = !taken.has(args.p_subject as string);
          taken.add(args.p_subject as string);
          return ok({ allowed, resetsAt: '2027-01-06T00:00:00Z' });
        }
        return ok({
          allowed: !options.refuse?.includes(args.p_kind as string),
          resetsAt: '2027-01-05T11:00:00Z',
        });
      }
      if (fn === 'service_invitation_get') {
        const found = options.found === null ? null : { ...invitation, ...options.found };
        return ok(found && { ...found, tokenOk: found.tokenOk && args.p_token === TOKEN });
      }
      throw new Error(`unexpected rpc ${fn}`);
    },
  };
  const user: RpcClient = {
    rpc(fn, args) {
      calls.push({ fn, args, as: 'user' });
      const list = options.list ?? [];
      if (list === 'forbidden') {
        return Promise.resolve({
          data: null,
          error: { code: 'PT403', message: 'dbCore.errors.forbidden' },
        });
      }
      return ok({ items: list.map((id) => ({ id })), total: list.length });
    },
  };

  const handler = invitationEmailHandler(
    { ...ENV, ...options.env },
    {
      service: () => service,
      user: () => user,
      verify: (jwt) =>
        Promise.resolve(
          jwt === 'inviter' || jwt === 'chairman'
            ? { sub: jwt === 'inviter' ? INVITER : CHAIRMAN, role: 'authenticated' }
            : null,
        ),
      providers: (config) => {
        const real = createProviders(config, { fetch, sinkStore: sink });
        return options.emailFails
          ? {
              ...real,
              email: {
                send: () =>
                  Promise.resolve({
                    ok: false as const,
                    error: { class: 'transient' as const, code: 'http_500' },
                  }),
              },
            }
          : real;
      },
      now: () => NOW,
      write: (line) => lines.push(line),
    },
  );

  async function post(
    body: unknown = { invitationId: ID, token: TOKEN },
    jwt: string | null = 'inviter',
  ) {
    const response = await handler(
      new Request('http://localhost/invitation-email', {
        method: 'POST',
        headers: jwt ? { authorization: `Bearer ${jwt}` } : {},
        body: JSON.stringify(body),
      }),
    );
    return { status: response.status, body: await response.json() };
  }

  return { post, calls, sink, lines };
}

Deno.test('mails the invitation’s own address a link built from APP_ORIGINS', async () => {
  const w = world();
  const answer = await w.post();
  assertEquals(answer.status, 200);
  invitationEmailResponseSchema.parse(answer.body);
  assertEquals(w.sink.items.length, 1);
  const [mail] = w.sink.items;
  assertEquals(mail!.to, 'invitee@example.org');
  assert(mail!.text.includes(`http://localhost:5010/invite/${TOKEN}`));
  // Bulgarian first, English after it, with the names in each language.
  const bg = mail!.text.indexOf('Капитул София');
  const en = mail!.text.indexOf('Ivan Petrov invites you to join Sofia Chapter');
  assert(bg >= 0 && en > bg);
  assert(mail!.text.includes('14'));
  assert(!w.lines.join('\n').includes(TOKEN));
  assert(!JSON.stringify(answer.body).includes(TOKEN));
  assert(!w.calls.some((call) => call.as === 'user'), 'the inviter needs no list lookup');
  assertEquals(
    w.calls
      .filter((c) => c.fn === 'service_counter_take')
      .map((c) => [c.args.p_kind, c.args.p_max]),
    [
      ['fn_user', 30],
      ['invite', 20],
      ['invite_token', 1],
      ['email_day_total', 90],
    ],
  );
});

Deno.test('a replayed call mails once; another token mails again', async () => {
  const w = world();
  assertEquals((await w.post()).body, { queued: true });
  assertEquals((await w.post()).body, { queued: true });
  assertEquals(w.sink.items.length, 1);
  const key = w.sink.items[0]!.meta.idempotencyKey as string;
  assert(key.startsWith(`invitation:${ID}:`));
  assert(!key.includes(TOKEN.slice(0, 8)));
});

Deno.test('a send that failed or met the daily cap may be tried again', async () => {
  for (const options of [{ emailFails: true }, { refuse: ['email_day_total'] }] as Options[]) {
    const w = world(options);
    const first = await w.post();
    assert(first.status !== 200);
    assertEquals((await w.post()).status, first.status);
    assertEquals(w.calls.filter((c) => c.fn === 'service_counter_release').length, 2);
  }
});

Deno.test('someone with authority over the chapter may send another’s invitation', async () => {
  const w = world({ list: [ID] });
  assertEquals((await w.post(undefined, 'chairman')).status, 200);
  const lookup = w.calls.find((call) => call.fn === 'invitation_list');
  assertEquals(lookup!.as, 'user');
  assertEquals((lookup!.args.p_query as { chapterId: string }).chapterId, invitation.chapterId);
});

Deno.test('a caller without authority over the chapter is refused', async () => {
  for (const list of [[], ['another-id'], 'forbidden'] as const) {
    const w = world({ list: list === 'forbidden' ? list : [...list] });
    const answer = await w.post(undefined, 'chairman');
    assertEquals(answer.status, 403);
    assertEquals(w.sink.items.length, 0);
  }
});

Deno.test('a wrong token, a dead or an unknown invitation mails nothing', async () => {
  const cases: [Options, number][] = [
    [{ found: { tokenOk: false } }, 403],
    [{ found: { status: 'expired' } }, 404],
    [{ found: { status: 'accepted' } }, 404],
    [{ found: { status: 'revoked' } }, 404],
    [{ found: { expiresAt: '2027-01-05T09:00:00Z' } }, 404],
    [{ found: null }, 404],
  ];
  for (const [options, status] of cases) {
    const w = world(options);
    assertEquals((await w.post()).status, status);
    assertEquals(w.sink.items.length, 0);
  }
  const w = world();
  assertEquals((await w.post({ invitationId: ID, token: 'another' })).status, 403);
});

Deno.test('a body that carries a link or an address is refused', async () => {
  const w = world();
  for (const extra of [{ link: 'https://evil.example/x' }, { email: 'evil@example.org' }]) {
    const answer = await w.post({ invitationId: ID, token: TOKEN, ...extra });
    assertEquals(answer.status, 422);
    assertEquals(answer.body.error.key, 'edgeErrors.errors.invalidRequest');
  }
  assertEquals(w.calls, []);
  assertEquals(w.sink.items.length, 0);
});

Deno.test('a missing or invalid JWT is 401 and reaches no database', async () => {
  const w = world();
  for (const jwt of [null, 'bad']) assertEquals((await w.post(undefined, jwt)).status, 401);
  assertEquals(w.calls, []);
});

Deno.test('the per-user and daily limits refuse with a retry time', async () => {
  for (const kind of ['fn_user', 'invite', 'email_day_total']) {
    const w = world({ refuse: [kind] });
    const answer = await w.post();
    assertEquals(answer.status, 429);
    assertEquals(answer.body.error.retryAfterSeconds, 3600);
    assertEquals(w.sink.items.length, 0);
  }
});

Deno.test('a provider failure answers deliveryFailed', async () => {
  const w = world({ emailFails: true });
  const answer = await w.post();
  assertEquals(answer.status, 503);
  assertEquals(answer.body.error.key, 'edgeErrors.errors.deliveryFailed');
});

Deno.test('missing configuration answers notConfigured', async () => {
  const w = world({ env: { CODE_HMAC_PEPPER: '' } });
  assertEquals((await w.post()).status, 503);
});
