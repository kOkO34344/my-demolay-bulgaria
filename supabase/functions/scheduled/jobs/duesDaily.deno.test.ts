import { assert, assertEquals } from '@std/assert';

import { duesDaily } from './duesDaily.ts';
import { fakes, hasNoPersonalData } from './testFakes.ts';

const ANSWER = {
  runDate: '2026-12-22',
  created: 12,
  voided: 1,
  reminders: 4,
  skippedNoAccount: 2,
  skippedNoDemId: 3,
};

/** Idempotent like the SQL: the second run of the day finds nothing new. */
function database() {
  let first = true;
  return {
    service_dues_run_daily: () => {
      const answer = first
        ? ANSWER
        : { ...ANSWER, created: 0, voided: 0, reminders: 0, skippedNoAccount: 0 };
      first = false;
      return answer;
    },
  };
}

Deno.test('calls the SQL once with the database clock and answers its counts', async () => {
  const fake = fakes({ rpc: database() });
  const result = await duesDaily(fake.context);
  assertEquals(result, { ok: true, summary: ANSWER });
  assertEquals(
    fake.calls.map((call) => call.name),
    ['service_dues_run_daily'],
  );
  assertEquals(fake.calls[0]!.args, {}, 'the date is the database clock, never an argument');
  assert(hasNoPersonalData(result.summary));
});

Deno.test('a second run of the day creates and sends nothing', async () => {
  const fake = fakes({ rpc: database() });
  await duesDaily(fake.context);
  const again = await duesDaily(fake.context);
  assertEquals(again.ok, true);
  assertEquals(again.summary.created, 0);
  assertEquals(again.summary.reminders, 0);
});

Deno.test('counts only: an unexpected key in the answer fails the job', async () => {
  const fake = fakes({
    rpc: {
      service_dues_run_daily: () => ({ ...ANSWER, emails: ['someone@example.org'] }),
    },
  });
  const result = await duesDaily(fake.context);
  assertEquals(result, { ok: false, summary: { failed: 1 } });
  assert(!fake.lines.join('\n').includes('example.org'));
});

Deno.test('a database failure is a failed run with no detail', async () => {
  const fake = fakes({
    rpc: {
      service_dues_run_daily: () => {
        throw new Error('boom');
      },
    },
  });
  const result = await duesDaily(fake.context);
  assertEquals(result, { ok: false, summary: { failed: 1 } });
  assertEquals(fake.lines.length, 1);
  assert(fake.lines[0]!.includes('dues_daily_failed'));
});
