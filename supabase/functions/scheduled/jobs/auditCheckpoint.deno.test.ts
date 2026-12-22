import { assert, assertEquals, assertStringIncludes } from '@std/assert';

import { auditCheckpoint } from './auditCheckpoint.ts';
import { fakes, hasNoPersonalData, type FakeOptions } from './testFakes.ts';

const HASH = 'ab'.repeat(32);

function head(overrides: Record<string, unknown> = {}) {
  return {
    id: 7,
    seq: 120,
    rowHash: HASH,
    chainOk: true,
    firstBadSeq: null,
    previous: { seq: 100, rowHash: 'cd'.repeat(32) },
    takenAt: '2026-12-22T02:30:00.000Z',
    ...overrides,
  };
}

async function run(checkpoint = head(), options: FakeOptions = {}) {
  const fake = fakes({ rpc: { audit_checkpoint_take: () => checkpoint }, ...options });
  const result = await auditCheckpoint(fake.context);
  const mark = fake.called('audit_checkpoint_mark')[0]?.args;
  return { fake, result, mark };
}

const failing = () => ({
  ok: false as const,
  error: { class: 'transient' as const, code: 'http_500' },
});

Deno.test('mails the head as the external copy and marks it', async () => {
  const { fake, result, mark } = await run();
  assertEquals(result.ok, true);
  assertEquals(result.summary, {
    seq: 120,
    chainOk: true,
    delivery: 'email',
    sent: 1,
    failed: 0,
  });
  assertEquals(mark, { p_id: 7, p_delivery: 'email' });
  assertEquals(fake.sent.length, 1);
  const [email] = fake.sent;
  assertEquals(email?.to, 'checkpoint@example.org');
  assertStringIncludes(email?.subject ?? '', '2026-12-22');
  assertStringIncludes(email?.subject ?? '', '120');
  assertStringIncludes(email?.text ?? '', HASH);
  assertEquals(email?.idempotencyKey, 'checkpoint:7:0');
  assert(hasNoPersonalData(result.summary));
  // The one daily budget of every email.
  assertEquals(fake.called('service_counter_take')[0]?.args.p_kind, 'email_day_total');
});

Deno.test('writes to at most three addresses', async () => {
  const { fake } = await run(head(), {
    config: { AUDIT_CHECKPOINT_EMAIL_TO: ['a@x.org', 'b@x.org', 'c@x.org', 'd@x.org'] },
  });
  assertEquals(
    fake.sent.map((m) => m.to),
    ['a@x.org', 'b@x.org', 'c@x.org'],
  );
});

Deno.test('without an address the checkpoint is taken and marked none', async () => {
  const { fake, result, mark } = await run(head(), { config: { AUDIT_CHECKPOINT_EMAIL_TO: [] } });
  assertEquals(result.ok, true);
  assertEquals(result.summary.delivery, 'none');
  assertEquals(mark?.p_delivery, 'none');
  assertEquals(fake.sent, []);
});

Deno.test('a copy that cannot be sent is marked failed', async () => {
  const provider = await run(head(), { send: failing });
  assertEquals(provider.result.ok, false);
  assertEquals(provider.mark?.p_delivery, 'failed');

  const budget = await run(head(), { config: { EMAIL_DAILY_MAX: 0 } });
  assertEquals(budget.mark?.p_delivery, 'failed');
  assertEquals(budget.fake.sent, []);
});

Deno.test('a broken chain is reported to the alert addresses', async () => {
  const { fake, result } = await run(head({ chainOk: false, firstBadSeq: 55 }));
  assertEquals(result.ok, false);
  assertEquals(result.alerted, true);
  assertEquals(result.summary.chainOk, false);
  assertEquals(
    fake.sent.map((m) => m.to),
    ['checkpoint@example.org', 'alerts@example.org'],
  );
  assertStringIncludes(fake.sent[1]?.text ?? '', '55');
});

Deno.test('a head that went backwards is a broken chain', async () => {
  const { fake, result } = await run(head({ seq: 90 }));
  assertEquals(result.ok, false);
  assertEquals(fake.sent.length, 2);
});

Deno.test('a second run takes a new checkpoint with its own message key', async () => {
  let id = 7;
  const fake = fakes({ rpc: { audit_checkpoint_take: () => head({ id: id++ }) } });
  await auditCheckpoint(fake.context);
  await auditCheckpoint(fake.context);
  assertEquals(
    fake.sent.map((m) => m.idempotencyKey),
    ['checkpoint:7:0', 'checkpoint:8:0'],
  );
});
