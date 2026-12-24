import { assert, assertEquals } from '@std/assert';

import { seniorTransition } from './seniorTransition.ts';
import { fakes, hasNoPersonalData } from './testFakes.ts';

/** Promotes once: the second run finds nobody (the SQL is idempotent). */
function database() {
  let members = 2;
  let people = 5;
  return {
    service_senior_transition_run: () => {
      const answer = { promotedMembers: members, promotedPeople: people };
      members = 0;
      people = 0;
      return answer;
    },
  };
}

Deno.test('calls the SQL once and answers its two counts', async () => {
  const fake = fakes({ rpc: database() });
  const result = await seniorTransition(fake.context);
  assertEquals(result, { ok: true, summary: { promotedMembers: 2, promotedPeople: 5 } });
  assertEquals(
    fake.calls.map((call) => call.name),
    ['service_senior_transition_run'],
  );
  assertEquals(fake.calls[0]!.args, {}, 'the date is the database clock, never an argument');
  assert(hasNoPersonalData(result.summary));
});

Deno.test('a second run changes nothing', async () => {
  const fake = fakes({ rpc: database() });
  await seniorTransition(fake.context);
  const again = await seniorTransition(fake.context);
  assertEquals(again, { ok: true, summary: { promotedMembers: 0, promotedPeople: 0 } });
});

Deno.test('counts only: a name or an address in the answer never reaches the summary', async () => {
  const fake = fakes({
    rpc: {
      service_senior_transition_run: () => ({
        promotedMembers: 1,
        promotedPeople: 0,
        names: ['Ivan Petrov'],
        emails: ['ivan@example.org'],
      }),
    },
  });
  // The answer is parsed strictly: an unexpected key fails the job instead of being passed on.
  const result = await seniorTransition(fake.context);
  assertEquals(result, { ok: false, summary: { failed: 1 } });
  assert(!fake.lines.join('\n').includes('Ivan'));
  assert(!fake.lines.join('\n').includes('example.org'));
});

Deno.test('a database failure is a failed run with no detail', async () => {
  const fake = fakes({
    rpc: {
      service_senior_transition_run: () => {
        throw new Error('boom');
      },
    },
  });
  const result = await seniorTransition(fake.context);
  assertEquals(result, { ok: false, summary: { failed: 1 } });
  assertEquals(fake.lines.length, 1);
  assert(fake.lines[0]!.includes('senior_transition_failed'));
});
