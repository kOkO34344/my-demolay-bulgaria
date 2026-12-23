import { assert, assertEquals } from '@std/assert';

import { authOrphans } from './authOrphans.ts';
import { fakes, hasNoPersonalData, uuid } from './testFakes.ts';

Deno.test('deletes exactly the users SQL returned, once', async () => {
  let ids = [uuid(1), uuid(2)];
  const fake = fakes({
    rpc: {
      service_orphan_auth_user_ids: () => {
        const answer = ids;
        ids = [];
        return answer;
      },
    },
  });
  const first = await authOrphans(fake.context);
  assertEquals(first, { ok: true, summary: { found: 2, deleted: 2, failed: 0 } });
  assertEquals(fake.deleted, [uuid(1), uuid(2)]);
  assertEquals(fake.called('service_orphan_auth_user_ids')[0]?.args, {
    p_older_than: '1 hour',
    p_limit: 100,
  });
  assert(hasNoPersonalData(first.summary));

  const second = await authOrphans(fake.context);
  assertEquals(second.summary, { found: 0, deleted: 0, failed: 0 });
  assertEquals(fake.deleted.length, 2);
});

Deno.test('a user already gone counts as deleted, another error fails the run', async () => {
  const fake = fakes({
    rpc: { service_orphan_auth_user_ids: () => [uuid(1), uuid(2), uuid(3)] },
    deleteUser: (id) =>
      id === uuid(1) ? { status: 404 } : id === uuid(2) ? { status: 500 } : null,
  });
  const result = await authOrphans(fake.context);
  assertEquals(result, { ok: false, summary: { found: 3, deleted: 2, failed: 1 } });
  assertEquals(fake.deleted, [uuid(3)]);
});
