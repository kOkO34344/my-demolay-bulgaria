import { assert, assertEquals } from '@std/assert';

import { purge } from './purge.ts';
import { fakes, hasNoPersonalData } from './testFakes.ts';

const nothing = { outboxDone: 0, outboxFailed: 0, counters: 0, jobRuns: 0, sinkMessages: 0 };

/** Deletes once: the second call finds nothing. */
function database() {
  let drafts = 3;
  let rows = 2;
  let done = 5;
  return {
    purge_expired_accounts_data: () => {
      const answer = { drafts, rateLimits: 0 };
      drafts = 0;
      return answer;
    },
    service_purge_registry_rows: () => {
      const answer = rows;
      rows = 0;
      return answer;
    },
    purge_service_data: () => {
      const answer = { ...nothing, outboxDone: done };
      done = 0;
      return answer;
    },
  };
}

Deno.test('runs the three purges in order and answers their counts', async () => {
  const fake = fakes({ rpc: database() });
  const first = await purge(fake.context);
  assertEquals(first, {
    ok: true,
    summary: {
      accounts: { drafts: 3, rateLimits: 0 },
      registryRows: 2,
      services: { ...nothing, outboxDone: 5 },
    },
  });
  assertEquals(
    fake.calls.map((call) => call.name),
    ['purge_expired_accounts_data', 'service_purge_registry_rows', 'purge_service_data'],
  );
  assert(hasNoPersonalData(first.summary));

  const second = await purge(fake.context);
  assertEquals(second.summary, {
    accounts: { drafts: 0, rateLimits: 0 },
    registryRows: 0,
    services: nothing,
  });
});

Deno.test('one failing purge does not stop the others', async () => {
  const fake = fakes({
    rpc: {
      ...database(),
      service_purge_registry_rows: () => {
        throw new Error('down');
      },
    },
  });
  const result = await purge(fake.context);
  assertEquals(result.ok, false);
  assertEquals(result.summary.failed, 1);
  assertEquals(result.summary.registryRows, undefined);
  assertEquals(fake.called('purge_service_data').length, 1);
});
