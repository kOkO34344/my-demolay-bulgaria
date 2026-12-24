import { assert, assertEquals } from '@std/assert';

import { sendOutboxResponseSchema } from '../../contracts/functions.ts';
import type { OutboxClaimRow, OutboxDigestRow } from '../../contracts/services.ts';
import { renderNotificationEmail } from '../_shared/core/notificationEmail.ts';
import { createLogger } from '../_shared/core/log.ts';
import { resendEmailProvider } from '../_shared/core/providers/emailResend.ts';
import type { EmailMessage, EmailProvider, EmailResult } from '../_shared/core/providers/types.ts';
import { sendOutboxHandler, type Database } from './handler.ts';
import {
  DIGEST_TIME_BUDGET_MS,
  runOutbox,
  TIME_BUDGET_MS,
  type CompleteOptions,
  type WorkerConfig,
  type WorkerDeps,
} from './worker.ts';

const config: WorkerConfig = {
  appBaseUrl: 'https://app.example.org',
  EMAIL_DAILY_MAX: 90,
  EMAIL_SYSTEM_RESERVE: 40,
  OUTBOX_BATCH: 20,
  EMAIL_PROVIDER: 'sink',
  CODE_HMAC_PEPPER: 'test-pepper',
};
const RESETS = '2026-12-23T00:00:00.000Z';

let serial = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++serial).padStart(12, '0')}`;

function row(overrides: Partial<OutboxClaimRow> = {}): OutboxClaimRow {
  return {
    id: uuid(),
    user_id: uuid(),
    category: 'announcements',
    key: 'messages.notifications.postPublished',
    params: { title: { en: 'Meeting', bg: 'Сбирка' }, summary: { en: 'Soon', bg: 'Скоро' } },
    attempts: 1,
    email: 'member@example.org',
    language: 'bg',
    ...overrides,
  };
}

/** The counters of one UTC day, as `service_counter_take` keeps them. */
function counterStore() {
  const hits = new Map<string, number>();
  return {
    hits,
    take(kind: string, subject: string, max: number) {
      const key = `${kind}:${subject}`;
      const current = hits.get(key) ?? 0;
      const allowed = current < max;
      if (allowed) hits.set(key, current + 1);
      return Promise.resolve({ allowed, hits: current + Number(allowed), max, resetsAt: RESETS });
    },
  };
}

interface Completed {
  ids: string[];
  outcome: string;
  options: CompleteOptions;
}

function fakes(
  options: {
    batches?: OutboxClaimRow[][];
    digests?: OutboxDigestRow[][];
    send?: (message: EmailMessage) => Promise<EmailResult>;
    counters?: ReturnType<typeof counterStore>;
    clock?: () => number;
  } = {},
) {
  const batches = [...(options.batches ?? [])];
  const digests = [...(options.digests ?? [])];
  const sent: EmailMessage[] = [];
  const completed: Completed[] = [];
  const claims: number[] = [];
  const retries: boolean[] = [];
  const pauses: number[] = [];
  const lines: string[] = [];
  const counters = options.counters ?? counterStore();
  const send = options.send ?? (() => Promise.resolve({ ok: true as const, providerId: 'p1' }));
  const deps: WorkerDeps = {
    claim(limit) {
      claims.push(limit);
      return Promise.resolve(batches.shift() ?? []);
    },
    claimDigests(_period, limit, retryOnly) {
      claims.push(limit);
      retries.push(retryOnly);
      return Promise.resolve(digests.shift() ?? []);
    },
    complete(ids, outcome, completeOptions = {}) {
      completed.push({ ids, outcome, options: completeOptions });
      return Promise.resolve();
    },
    counter: (kind, subject, max) => counters.take(kind, subject, max),
    emailProvider: {
      send(message) {
        sent.push(message);
        return send(message);
      },
    },
    clock: options.clock ?? (() => 0),
    pause(ms) {
      pauses.push(ms);
      return Promise.resolve();
    },
    log: createLogger({}, (line) => lines.push(line)),
  };
  return { deps, sent, completed, claims, retries, pauses, lines, counters };
}

const immediate = (deps: WorkerDeps, overrides: Partial<WorkerConfig> = {}) =>
  runOutbox(deps, { ...config, ...overrides }, { mode: 'immediate' });

Deno.test('each member is written in their own language and the row is marked sent', async () => {
  const bg = row();
  const en = row({ language: 'en', email: 'parent@example.org' });
  const f = fakes({ batches: [[bg, en]] });
  const result = await immediate(f.deps);
  sendOutboxResponseSchema.parse(result);
  assertEquals(result, { claimed: 2, sent: 2, retried: 0, failed: 0, skipped: 0, capped: false });
  assertEquals(
    f.sent.map((m) => [m.to, m.subject, m.idempotencyKey]),
    [
      ['member@example.org', 'My DeMolay: Ново съобщение: Сбирка', `outbox:${bg.id}`],
      ['parent@example.org', 'My DeMolay: New announcement: Meeting', `outbox:${en.id}`],
    ],
  );
  assertEquals(f.completed[0], { ids: [bg.id], outcome: 'sent', options: { providerId: 'p1' } });
  assertEquals(
    f.lines.some((line) => /example\.org|Сбирка|Meeting/.test(line)),
    false,
  );
});

Deno.test(
  'provider answers 429, 500 and a network error are transient, 422 permanent',
  async () => {
    const answers: (() => Promise<Response>)[] = [
      () => Promise.resolve(new Response('{}', { status: 500 })),
      () => Promise.reject(new TypeError('network')),
      () => Promise.resolve(new Response('{"name":"validation_error"}', { status: 422 })),
      () => Promise.resolve(new Response('{}', { status: 429, headers: { 'retry-after': '120' } })),
    ];
    const rows = answers.map(() => row());
    const resend = resendEmailProvider(
      { apiKey: 'fake', from: 'a@example.org' },
      { fetch: () => answers.shift()!() },
    );
    const f = fakes({ batches: [rows], send: (message) => resend.send(message) });
    const result = await immediate(f.deps);
    assertEquals([result.sent, result.retried, result.failed], [0, 2, 1]);
    assertEquals(
      f.completed.map((c) => [c.outcome, c.options.error]),
      [
        ['transient', 'http_500'],
        ['transient', 'network'],
        ['permanent', 'validation_error'],
        ['release', 'http_429'],
      ],
    );
    assertEquals(f.completed[3]!.options.retryAt, new Date(120_000).toISOString());
    assert(result.capped);
  },
);

Deno.test(
  'the fifth transient failure counts as failed and a throwing provider is transient',
  async () => {
    const f = fakes({
      batches: [[row({ attempts: 5 }), row()]],
      send: () => Promise.reject(new Error('boom')),
    });
    const result = await immediate(f.deps);
    assertEquals([result.failed, result.retried], [1, 1]);
    assertEquals(
      f.completed.map((c) => c.options.error),
      ['provider_error', 'provider_error'],
    );
  },
);

Deno.test('an unknown key or bad params fail for good without using the budget', async () => {
  const rows = [row({ key: 'messages.notifications.nothing' }), row({ params: null as never })];
  const f = fakes({ batches: [rows] });
  const result = await immediate(f.deps);
  assertEquals(result.failed, 2);
  assertEquals(f.sent, []);
  assertEquals(
    f.completed.map((c) => [c.outcome, c.options.error]),
    [
      ['permanent', 'no_template'],
      ['permanent', 'no_template'],
    ],
  );
  assertEquals(f.counters.hits.size, 0);
});

Deno.test(
  'at the cap the rest is released until the reset, after the account notices',
  async () => {
    const rows = [
      row({ category: 'account', key: 'dbCore.notifications.accountSuspended' }),
      row(),
      row(),
    ];
    const f = fakes({ batches: [rows, [row()]] });
    const result = await immediate(f.deps, {
      EMAIL_DAILY_MAX: 2,
      EMAIL_SYSTEM_RESERVE: 1,
      OUTBOX_BATCH: 3,
    });
    assertEquals(result, { claimed: 3, sent: 1, retried: 0, failed: 0, skipped: 0, capped: true });
    assertEquals(f.completed[1], {
      ids: [rows[1]!.id, rows[2]!.id],
      outcome: 'release',
      options: { error: 'daily_cap', retryAt: RESETS },
    });
    assertEquals(f.claims.length, 1);
  },
);

Deno.test(
  'system and outbox mail together never pass the daily maximum, in either order',
  async () => {
    const counters = counterStore();
    const subjects = fakes({ counters, batches: [[row()]] });
    await immediate(subjects.deps);
    const total = [...counters.hits.keys()].find((key) => key.startsWith('email_day_total:'))!;
    const subject = total.slice('email_day_total:'.length);
    // What the signup and hook functions do: they take only the shared total.
    const system = async (n: number) => {
      let allowed = 0;
      for (let i = 0; i < n; i += 1) {
        if ((await counters.take('email_day_total', subject, 90)).allowed) allowed += 1;
      }
      return allowed;
    };
    const outbox = async () => {
      const f = fakes({
        counters,
        batches: Array.from({ length: 5 }, () => Array.from({ length: 20 }, () => row())),
      });
      await immediate(f.deps);
      return f.sent.length;
    };

    for (const systemFirst of [true, false]) {
      counters.hits.clear();
      const [first, second] = systemFirst
        ? [await system(200), await outbox()]
        : [await outbox(), await system(200)];
      assertEquals(first + second, 90);
      assertEquals(systemFirst ? second : first, systemFirst ? 0 : 50);
    }
  },
);

Deno.test('claims stop after five, on a short batch and when nothing is due', async () => {
  const full = () => Array.from({ length: 2 }, () => row());
  const many = fakes({ batches: Array.from({ length: 9 }, full) });
  assertEquals((await immediate(many.deps, { OUTBOX_BATCH: 2 })).claimed, 10);
  assertEquals(many.claims.length, 5);

  const short = fakes({ batches: [[row()], [row()]] });
  await immediate(short.deps);
  assertEquals(short.claims, [20]);

  const none = fakes();
  assertEquals((await immediate(none.deps)).claimed, 0);
  assertEquals(none.completed, []);

  const limited = fakes({ batches: [full()] });
  await runOutbox(limited.deps, config, { mode: 'immediate', limit: 2 });
  assertEquals(limited.claims, [2]);
});

Deno.test('out of time the claimed rows are released at once', async () => {
  let now = 0;
  const rows = [row(), row(), row()];
  const f = fakes({
    batches: [rows],
    clock: () => now,
    send: () => {
      now += TIME_BUDGET_MS;
      return Promise.resolve({ ok: true });
    },
  });
  const result = await immediate(f.deps);
  assertEquals(result.sent, 1);
  assertEquals(f.completed[1]!.ids, [rows[1]!.id, rows[2]!.id]);
  assertEquals(f.completed[1]!.outcome, 'release');
  assertEquals(f.completed[1]!.options.retryAt, new Date(now).toISOString());
});

Deno.test('a crash between send and complete sends again with the same key', async () => {
  const again = row();
  const first = fakes({ batches: [[again]] });
  first.deps.complete = () => Promise.reject(new Error('connection lost'));
  await immediate(first.deps).catch(() => {});
  // The lease ran out: the next worker claims the row again.
  const second = fakes({ batches: [[{ ...again, attempts: 2 }]] });
  await immediate(second.deps);
  assertEquals(first.sent[0]!.idempotencyKey, second.sent[0]!.idempotencyKey);
});

Deno.test('two runs at once take different rows and send each once', async () => {
  const rows = [row(), row(), row(), row()];
  const shared = [rows.slice(0, 2), rows.slice(2)];
  const counters = counterStore();
  const a = fakes({ counters });
  const b = fakes({ counters });
  for (const f of [a, b]) f.deps.claim = () => Promise.resolve(shared.shift() ?? []);
  await Promise.all([immediate(a.deps), immediate(b.deps)]);
  const keys = [...a.sent, ...b.sent].map((m) => m.idempotencyKey).sort();
  assertEquals(keys, rows.map((r) => `outbox:${r.id}`).sort());
});

for (const [name, reply, seconds] of [
  ['the Gmail quota', { class: 'transient', code: 'smtp_quota', retryAfterSeconds: 3600 }, 3600],
  ['a revoked password', { class: 'permanent', code: 'smtp_auth_failed' }, 3600],
  ['an unreachable provider', { class: 'transient', code: 'network' }, 300],
] as const) {
  Deno.test(`${name} stops the run and costs no row an attempt`, async () => {
    const claimed = [row({ category: 'account', attempts: 5 }), row()];
    const waiting = [row()];
    const f = fakes({
      batches: [claimed, waiting],
      send: () => Promise.resolve({ ok: false, error: { ...reply, senderFault: true } }),
    });
    const result = await immediate(f.deps, { OUTBOX_BATCH: 2 });
    assertEquals([f.sent.length, result.failed], [1, 0]);
    assertEquals(result.capped, reply.code === 'smtp_quota');
    assertEquals(
      f.completed.map((c) => [c.ids, c.outcome]),
      [
        [[claimed[0]!.id], 'release'],
        [[claimed[1]!.id], 'release'],
        [[waiting[0]!.id], 'release'],
      ],
    );
    const retryAt = new Date(seconds * 1000).toISOString();
    assert(f.completed.every((c) => c.options.retryAt === retryAt));
  });
}

function digest(language: 'bg' | 'en'): OutboxDigestRow {
  const item = (category: string, key: string, title: string) => ({
    id: uuid(),
    category,
    key,
    params: { title: { en: title, bg: title } },
    createdAt: '2026-12-22T01:00:00.000Z',
  });
  const items = [
    item('announcements', 'messages.notifications.postPublished', 'One'),
    item('events', 'messages.notifications.eventPublished', 'Two'),
    item('announcements', 'messages.notifications.postPublished', 'Three'),
  ];
  return {
    user_id: uuid(),
    email: 'member@example.org',
    language,
    ids: items.map((i) => i.id),
    items,
  };
}

const daily = (deps: WorkerDeps, overrides: Partial<WorkerConfig> = {}) =>
  runOutbox(deps, { ...config, ...overrides }, { mode: 'digest', period: 'daily' });

Deno.test('a digest is one email, counted once and completed together', async () => {
  const member = digest('en');
  const f = fakes({ digests: [[member]] });
  const result = await daily(f.deps);
  assertEquals([result.claimed, result.sent, f.sent.length], [3, 3, 1]);
  assertEquals(f.sent[0]!.subject, 'My DeMolay: Your daily summary');
  assert(f.sent[0]!.text.includes('- New event: Two'));
  assertEquals(f.completed, [{ ids: member.ids, outcome: 'sent', options: { providerId: 'p1' } }]);
  assertEquals([...f.counters.hits.values()], [1, 1]);
});

Deno.test('a digest item without a template fails alone and the others are sent', async () => {
  const member = digest('bg');
  member.items[1]!.key = 'messages.notifications.nothing';
  const f = fakes({ digests: [[member]] });
  const result = await daily(f.deps);
  assertEquals([result.sent, result.failed], [2, 1]);
  assertEquals(f.completed[0]!.ids, [member.ids[1]!]);
  assertEquals(f.completed[1]!.ids, [member.ids[0]!, member.ids[2]!]);
});

Deno.test('the cap releases every claimed digest until the reset', async () => {
  const members = [digest('bg'), digest('en'), digest('en')];
  const f = fakes({ digests: [members] });
  const result = await daily(f.deps, { EMAIL_DAILY_MAX: 2, EMAIL_SYSTEM_RESERVE: 1 });
  assert(result.capped);
  assertEquals(f.completed[1]!.ids, [...members[1]!.ids, ...members[2]!.ids]);
  assertEquals(f.completed[1]!.options.retryAt, RESETS);
});

Deno.test('a retry run asks for touched rows only and keeps the key of the digest', async () => {
  const member = digest('en');
  const first = fakes({
    digests: [[member]],
    send: () => Promise.resolve({ ok: false, error: { class: 'transient', code: 'http_500' } }),
  });
  await daily(first.deps);
  const again = fakes({ digests: [[member]] });
  await runOutbox(again.deps, config, { mode: 'digest', period: 'daily', retry: true });
  assertEquals(
    [first.retries, again.retries],
    [
      [false, false],
      [true, true],
    ],
  );
  assertEquals(again.sent[0]!.idempotencyKey, first.sent[0]!.idempotencyKey);
});

/** A clock that `pause` and each send move, and the times the sends started. */
function paceRun(provider: 'sink' | 'resend', sendTakes: number) {
  let now = 1000;
  const starts: number[] = [];
  const f = fakes({
    batches: [[row(), row(), row()]],
    digests: [[digest('en'), digest('bg')]],
    clock: () => now,
    send: () => {
      starts.push(now);
      now += sendTakes;
      return Promise.resolve({ ok: true });
    },
  });
  const pauses: number[] = [];
  f.deps.pause = (ms) => {
    pauses.push(ms);
    now += ms;
    return Promise.resolve();
  };
  return { f, starts, pauses, overrides: { EMAIL_PROVIDER: provider } as const };
}

Deno.test('with Resend two sends start at least 600 ms apart, with the sink at once', async () => {
  const resend = paceRun('resend', 100);
  await immediate(resend.f.deps, resend.overrides);
  assertEquals(resend.starts, [1000, 1600, 2200]);
  assertEquals(resend.pauses, [500, 500]);

  const slow = paceRun('resend', 700);
  await immediate(slow.f.deps, slow.overrides);
  assertEquals(slow.pauses, []);

  const digests = paceRun('resend', 0);
  await daily(digests.f.deps, digests.overrides);
  assertEquals(digests.starts, [1000, 1600]);

  const sink = paceRun('sink', 0);
  await immediate(sink.f.deps, sink.overrides);
  assertEquals([sink.starts, sink.pauses], [[1000, 1000, 1000], []]);
});

Deno.test('the pauses count into the time budget', async () => {
  const run = paceRun('resend', 0);
  run.f.deps.claim = (limit) => Promise.resolve(Array.from({ length: limit }, () => row()));
  const result = await immediate(run.f.deps, { ...run.overrides, OUTBOX_BATCH: 50 });
  // Sends start 0, 600, ... ms into the run, until the budget is used up.
  assertEquals(result.sent, Math.ceil(TIME_BUDGET_MS / 600) + 1);
});

const env = {
  DM_ENV: 'local',
  APP_ORIGINS: 'http://localhost:5009',
  CODE_HMAC_PEPPER: 'test-pepper',
  CRON_SECRET: 'test-cron',
  SCHEDULER_KEY: 'test-scheduler',
};

function handler(rows: OutboxClaimRow[]) {
  const calls: [string, Record<string, unknown>][] = [];
  let connected = 0;
  const database: Database = {
    rpc(name, args) {
      calls.push([name, args]);
      const data =
        name === 'outbox_claim'
          ? rows
          : name === 'service_counter_take'
            ? { allowed: true, hits: 1, max: 1, resetsAt: RESETS }
            : 1;
      return Promise.resolve({ data, error: null });
    },
  };
  const emailProvider: EmailProvider = { send: () => Promise.resolve({ ok: true }) };
  const run = sendOutboxHandler(
    env,
    () => {
      connected += 1;
      return { database, emailProvider };
    },
    () => {},
  );
  const post = (key: string | null, body: string) =>
    run(
      new Request('http://localhost/send-outbox', {
        method: 'POST',
        headers: key === null ? {} : { 'x-dm-cron-key': key },
        body,
      }),
    );
  return { post, calls, connected: () => connected };
}

Deno.test('a wrong or missing key never reaches the database', async () => {
  const h = handler([]);
  for (const key of [null, '', 'wrong', 'test-cron2']) {
    for (const body of ['{"mode":"immediate"}', 'nonsense']) {
      const response = await h.post(key, body);
      assertEquals(response.status, 401);
      assertEquals((await response.json()).error.key, 'edgeErrors.errors.unauthorized');
    }
  }
  assertEquals([h.connected(), h.calls.length], [0, 0]);
});

Deno.test('the cron and scheduler keys run the service functions of M4b.1', async () => {
  for (const key of ['test-cron', 'test-scheduler']) {
    const h = handler([row()]);
    const response = await h.post(key, '{"mode":"immediate"}');
    assertEquals(response.status, 200);
    assertEquals(sendOutboxResponseSchema.parse(await response.json()).sent, 1);
    assertEquals(
      h.calls.map(([name]) => name),
      ['outbox_claim', 'service_counter_take', 'service_counter_take', 'outbox_complete'],
    );
    assertEquals(h.calls[1]![1].p_unit, 'day');
    assertEquals(h.calls[1]![1].p_max, 50);
    assertEquals(h.calls[2]![1].p_max, 90);
  }
});

Deno.test('a malformed request is refused', async () => {
  const h = handler([]);
  for (const body of ['', '{}', '{"mode":"digest"}', '{"mode":"immediate","limit":0}']) {
    assertEquals((await h.post('test-cron', body)).status, 422);
  }
  assertEquals(h.calls.length, 0);
});

Deno.test(
  'a stopped digest run marks the members it never claimed, a retry run does not',
  async () => {
    const chunks = () => [[digest('bg'), digest('en')], [digest('en')], [digest('bg')]];
    const quota = () =>
      Promise.resolve({
        ok: false as const,
        error: { class: 'transient' as const, code: 'smtp_quota', senderFault: true },
      });
    const cases = [{ overrides: { EMAIL_DAILY_MAX: 1, EMAIL_SYSTEM_RESERVE: 1 } }, { send: quota }];
    for (const { overrides, send } of cases) {
      const members = chunks();
      const f = fakes({ digests: [...members], ...(send && { send }) });
      await daily(f.deps, overrides);
      const released = f.completed.filter((c) => c.outcome === 'release').flatMap((c) => c.ids);
      assertEquals(
        released,
        members.flat().flatMap((m) => m.ids),
      );

      const retry = fakes({ digests: chunks(), ...(send && { send }) });
      await runOutbox(
        retry.deps,
        { ...config, ...overrides },
        { mode: 'digest', period: 'daily', retry: true },
      );
      assertEquals(retry.claims.length, 1);
    }
  },
);

Deno.test('out of time, the digests not yet claimed are marked for the retry runs', async () => {
  let now = 0;
  const members = [[digest('en')], [digest('bg')]];
  const f = fakes({
    digests: [...members],
    clock: () => now,
    send: () => {
      now += DIGEST_TIME_BUDGET_MS;
      return Promise.resolve({ ok: true });
    },
  });
  await daily(f.deps);
  assertEquals(f.completed[1]!.ids, members[1]![0]!.ids);
  assertEquals(f.completed[1]!.outcome, 'release');
  assertEquals(f.completed[1]!.options.retryAt, new Date(now + 60_000).toISOString());
});

Deno.test(
  'a burst of event mail past the daily budget waits for the next day and is never dropped',
  async () => {
    const eventId = '3f0e7a1c-5d2b-4c8e-9a6f-0b1d2c3e4f5a';
    const event = () =>
      row({
        category: 'events',
        key: 'messages.notifications.eventAdded',
        params: { eventId, chapterId: uuid() },
      });
    const today = [event(), event(), event(), event(), event()];
    // Budget of 3 for the outbox lane: 90 - 87 reserve.
    const f = fakes({ batches: [today] });
    const first = await immediate(f.deps, { EMAIL_DAILY_MAX: 90, EMAIL_SYSTEM_RESERVE: 87 });
    assertEquals(first, { claimed: 5, sent: 3, retried: 0, failed: 0, skipped: 0, capped: true });
    const held = f.completed.find((c) => c.outcome === 'release')!;
    assertEquals(held.ids, [today[3]!.id, today[4]!.id]);
    // Released with the reset time and without a failure: SQL gives the attempt back and keeps the row pending.
    assertEquals(held.options, { error: 'daily_cap', retryAt: RESETS });
    assert(f.completed.every((c) => c.outcome !== 'permanent' && c.outcome !== 'transient'));
    // The next day has a fresh counter, and the same two rows go out.
    const tomorrow = fakes({ batches: [[today[3]!, today[4]!]] });
    const second = await immediate(tomorrow.deps, {
      EMAIL_DAILY_MAX: 90,
      EMAIL_SYSTEM_RESERVE: 87,
    });
    assertEquals(second, { claimed: 2, sent: 2, retried: 0, failed: 0, skipped: 0, capped: false });
    // Each mail links to the event, and its subject is the new-event title in the member's language.
    const mail = tomorrow.sent[0]!;
    assert(mail.subject.startsWith('My DeMolay: Ново събитие'));
    assert(mail.html.includes(`${config.appBaseUrl}/events/${eventId}`));
  },
);

Deno.test(
  'event mail links to the event, in both languages, and a bad id falls back to the inbox',
  () => {
    const eventId = '3f0e7a1c-5d2b-4c8e-9a6f-0b1d2c3e4f5a';
    for (const [key, language, subject] of [
      ['messages.notifications.eventAdded', 'en', 'My DeMolay: New event in your chapter'],
      [
        'messages.notifications.eventAddedParent',
        'bg',
        'My DeMolay: Ново събитие в обителта на вашето дете',
      ],
      ['messages.notifications.eventAddedAdmin', 'en', 'My DeMolay: New event in a chapter'],
    ] as const) {
      const email = renderNotificationEmail({
        key,
        params: { eventId, chapterId: 'c0a00000-0000-4000-8000-000000000001' },
        category: 'events',
        language,
        appBaseUrl: 'https://app.example.org',
      });
      assertEquals(email.subject, subject);
      assert(email.html.includes(`https://app.example.org/events/${eventId}`));
    }
    const odd = renderNotificationEmail({
      key: 'messages.notifications.eventAdded',
      params: { eventId: '../../admin' },
      category: 'events',
      language: 'en',
      appBaseUrl: 'https://app.example.org',
    });
    assert(!odd.html.includes('/events/'));
    assert(odd.html.includes('https://app.example.org/notifications'));
  },
);
