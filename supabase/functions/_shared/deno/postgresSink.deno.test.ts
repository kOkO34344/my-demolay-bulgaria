import { assertEquals, assertRejects } from '@std/assert';

import { postgresSink, type SqlClient } from './postgresSink.ts';

function fake(present: boolean) {
  const calls: { query: string; params: unknown[] | undefined }[] = [];
  let ended = 0;
  const connect = (): SqlClient => ({
    unsafe(query, params) {
      calls.push({ query, params });
      if (query.includes('to_regclass')) return Promise.resolve([{ present }]);
      if (query.includes('insert')) return Promise.resolve([{ id: '7' }]);
      return Promise.resolve([
        {
          id: '7',
          created_at: new Date('2026-01-02T03:04:05Z'),
          channel: 'sms',
          recipient: '359000000900',
          subject: null,
          body: 'hi',
          meta: {},
        },
      ]);
    },
    end() {
      ended += 1;
      return Promise.resolve();
    },
  });
  return { calls, connect, ended: () => ended };
}

Deno.test('writes and reads with bound parameters and closes the connection', async () => {
  const db = fake(true);
  const sink = postgresSink('postgres://local', db.connect);
  const entry = { channel: 'sms' as const, to: "x' --", subject: null, text: 'hi', meta: {} };
  assertEquals(await sink.put(entry), { id: 7 });
  assertEquals(db.calls[1]?.params?.[1], "x' --");
  assertEquals(db.calls[1]?.query.includes("x' --"), false);
  assertEquals(await sink.list({ limit: 1 }), [
    {
      id: 7,
      createdAt: '2026-01-02T03:04:05.000Z',
      channel: 'sms',
      to: '359000000900',
      subject: null,
      text: 'hi',
      meta: {},
    },
  ]);
  assertEquals(db.ended(), 2);
});

Deno.test('throws without the table, as in production, and without a URL', async () => {
  const db = fake(false);
  await assertRejects(
    () => postgresSink('postgres://local', db.connect).list({ limit: 1 }),
    Error,
    'does not exist',
  );
  assertEquals(db.ended(), 1);
  await assertRejects(() => postgresSink('', db.connect).list({ limit: 1 }), Error);
});
