import { assert, assertEquals } from '@std/assert';

import { scheduledResponseSchema, SCHEDULED_JOBS } from '../../contracts/functions.ts';
import { scheduledHandler } from './handler.ts';
import { fakes, hasNoPersonalData, NOW, type FakeOptions } from './jobs/testFakes.ts';

const env = {
  DM_ENV: 'local',
  APP_ORIGINS: 'http://localhost:5009',
  CODE_HMAC_PEPPER: 'test-pepper',
  CRON_SECRET: 'test-cron',
  SCHEDULER_KEY: 'test-scheduler',
  ALERT_EMAIL_TO: 'alerts@example.org',
};

const failingPurge: FakeOptions = {
  rpc: {
    purge_expired_accounts_data: () => {
      throw new Error('down');
    },
    service_purge_registry_rows: () => 0,
    purge_service_data: () => ({
      outboxDone: 0,
      outboxFailed: 0,
      counters: 0,
      jobRuns: 0,
      sinkMessages: 0,
    }),
  },
};

function setup(options: FakeOptions = {}, extraEnv: Record<string, string> = {}) {
  const fake = fakes(options);
  let connected = 0;
  const handler = scheduledHandler(
    { ...env, ...extraEnv },
    () => {
      connected += 1;
      return { database: fake.context.database, emailProvider: fake.context.emailProvider };
    },
    () => {},
    () => NOW,
  );
  const call = (body: unknown, key: string | null = 'test-scheduler') =>
    handler(
      new Request('http://localhost/scheduled', {
        method: 'POST',
        headers: key === null ? {} : { 'x-dm-cron-key': key },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      }),
    );
  return { fake, call, connected: () => connected };
}

const orphans: FakeOptions = { rpc: { service_orphan_auth_user_ids: () => [] } };

Deno.test('a wrong or missing key never reaches the database', async () => {
  const { fake, call, connected } = setup(orphans);
  for (const key of [null, 'wrong', 'test-scheduler2', 'test-cro']) {
    for (const body of [{ job: 'purge' }, 'not json']) {
      const response = await call(body, key);
      assertEquals(response.status, 401);
      await response.body?.cancel();
    }
  }
  assertEquals(connected(), 0);
  assertEquals(fake.calls, []);
});

Deno.test('the cron and the scheduler key both run a job, which is recorded', async () => {
  for (const key of ['test-cron', 'test-scheduler']) {
    const { fake, call } = setup(orphans);
    const response = await call({ job: 'auth-orphans' }, key);
    assertEquals(response.status, 200);
    const body = scheduledResponseSchema.parse(await response.json());
    assertEquals(body, {
      job: 'auth-orphans',
      ok: true,
      summary: { found: 0, deleted: 0, failed: 0 },
    });
    assertEquals(fake.called('job_run_record')[0]?.args, {
      p_job: 'auth-orphans',
      p_ok: true,
      p_summary: body.summary,
    });
    assertEquals(fake.sent, []);
  }
});

Deno.test('an unknown job is refused before the database', async () => {
  const { call, connected } = setup();
  for (const body of [{ job: 'drop-everything' }, { job: 'purge', extra: 1 }, {}, 'x']) {
    const response = await call(body);
    assertEquals(response.status, 422);
    await response.body?.cancel();
  }
  assertEquals(connected(), 0);
});

Deno.test('a failed job is recorded and reported once a day', async () => {
  const { fake, call } = setup(failingPurge);
  for (let i = 0; i < 2; i += 1) {
    const response = await call({ job: 'purge' });
    assertEquals(response.status, 200);
    assertEquals((await response.json()).ok, false);
  }
  assertEquals(fake.called('job_run_record').length, 2);
  assertEquals(
    fake.sent.map((m) => m.to),
    ['alerts@example.org'],
  );
  assert(fake.sent[0]?.subject.includes('purge'));
  const alert = fake.called('service_counter_take').filter((c) => c.args.p_kind === 'alert');
  assertEquals(alert.length, 2);
  assertEquals(alert[0]?.args.p_max, 1);
  assertEquals(alert[0]?.args.p_unit, 'day');
});

Deno.test('a job that throws is still recorded', async () => {
  const { fake, call } = setup({
    rpc: {
      audit_checkpoint_take: () => {
        throw new Error('down');
      },
    },
  });
  const response = await call({ job: 'audit-checkpoint' });
  assertEquals(await response.json(), {
    job: 'audit-checkpoint',
    ok: false,
    summary: { error: 'failed' },
  });
  assertEquals(fake.called('job_run_record')[0]?.args.p_ok, false);
  assertEquals(fake.sent.length, 1);
});

Deno.test('an alert that cannot be sent does not stop the record', async () => {
  const { fake, call } = setup({
    ...failingPurge,
    send: () => ({ ok: false, error: { class: 'transient', code: 'http_500' } }),
  });
  const response = await call({ job: 'purge' });
  assertEquals(response.status, 200);
  await response.body?.cancel();
  assertEquals(fake.called('job_run_record').length, 1);
});

Deno.test(
  'every job of the contract is dispatched and recorded without personal data',
  async () => {
    for (const job of SCHEDULED_JOBS) {
      const { fake, call } = setup();
      const response = await call({ job });
      const body = scheduledResponseSchema.parse(await response.json());
      assertEquals(body.job, job);
      assertEquals(fake.called('job_run_record')[0]?.args.p_job, job);
      assert(hasNoPersonalData(body.summary));
    }
  },
);

Deno.test('a missing pepper answers 503', async () => {
  const { call, connected } = setup({}, { CODE_HMAC_PEPPER: '' });
  const response = await call({ job: 'purge' });
  assertEquals(response.status, 503);
  await response.body?.cancel();
  assertEquals(connected(), 0);
});
