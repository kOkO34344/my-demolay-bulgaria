import { assert, assertEquals } from '@std/assert';

import { sweepStorage } from './sweepStorage.ts';
import { fakes, hasNoPersonalData, uuid, type FakeOptions } from './testFakes.ts';

const HOUR = 3_600_000;

interface StoredObject {
  bucket: string;
  name: string;
  age: number;
}

/**
 * A store that lists as the SQL does: by the age it is asked for, up to the limit. `reservations`
 * are unconsumed uploads; their objects may be missing.
 */
function world(objects: StoredObject[], reservations: { id: string; storage_path: string }[] = []) {
  const stored = [...objects];
  let pending = [...reservations];
  const list = (bucket: string, args: Record<string, unknown>, prefix = '') => {
    const hours = Number(String(args.p_min_age).split(' ')[0]);
    return stored
      .filter((o) => o.bucket === bucket && o.name.startsWith(prefix) && o.age > hours * HOUR)
      .slice(0, args.p_limit as number)
      .map((o) => o.name);
  };
  const options: FakeOptions = {
    rpc: {
      storage_orphans: (args) => list(args.p_bucket as string, args),
      watermark_leftovers: (args) => list('resources', args, '_watermarked/'),
      resource_uploads_expired: ({ p_limit }) => pending.slice(0, p_limit as number),
      resource_uploads_forget: ({ p_ids }) => {
        const before = pending.length;
        pending = pending.filter((row) => !(p_ids as string[]).includes(row.id));
        return before - pending.length;
      },
    },
  };
  const run = async (extra: FakeOptions = {}) => {
    const fake = fakes({ ...options, ...extra });
    const result = await sweepStorage(fake.context);
    for (const { bucket, paths } of fake.removed) {
      for (const path of paths) {
        const at = stored.findIndex((o) => o.bucket === bucket && o.name === path);
        if (at >= 0) stored.splice(at, 1);
      }
    }
    return { fake, result };
  };
  return { run, stored, pending: () => pending };
}

const old = (bucket: string, name: string, age = 25 * HOUR) => ({ bucket, name, age });

Deno.test('removes the orphans of the three buckets and leaves young objects', async () => {
  const { run, stored } = world([
    old('post-photos', 'a.jpg'),
    old('avatars', 'b.jpg'),
    old('event-images', 'c.jpg'),
    old('avatars', 'young.jpg', 23 * HOUR),
  ]);
  const { fake, result } = await run();
  assertEquals(result, {
    ok: true,
    summary: { postPhotos: 1, avatars: 1, eventImages: 1, reservations: 0, watermarks: 0 },
  });
  assertEquals(
    stored.map((o) => o.name),
    ['young.jpg'],
  );
  for (const call of fake.called('storage_orphans')) {
    assertEquals(call.args.p_min_age, '24 hours');
    assertEquals(call.args.p_limit, 200);
  }
  assert(hasNoPersonalData(result.summary));

  const second = await run();
  assertEquals(second.fake.removed, []);
});

Deno.test('takes 200 orphans a run and removes them 100 at a time', async () => {
  const { run, stored } = world(
    Array.from({ length: 250 }, (_, i) => old('post-photos', `${i}.jpg`)),
  );
  const { fake, result } = await run();
  assertEquals(result.summary.postPhotos, 200);
  assertEquals(
    fake.removed.map((r) => r.paths.length),
    [100, 100],
  );
  assertEquals(stored.length, 50);
  assertEquals((await run()).result.summary.postPhotos, 50);
});

Deno.test('forgets expired reservations, also when the object is missing', async () => {
  const rows = [
    { id: uuid(1), storage_path: 'u/one.pdf' },
    { id: uuid(2), storage_path: 'u/missing.pdf' },
  ];
  const { run, pending } = world([old('resources', 'u/one.pdf')], rows);
  const { fake, result } = await run();
  assertEquals(result.ok, true);
  assertEquals(result.summary.reservations, 2);
  assertEquals(fake.removed, [{ bucket: 'resources', paths: ['u/one.pdf', 'u/missing.pdf'] }]);
  assertEquals(pending(), []);
  assertEquals(fake.called('resource_uploads_expired')[0]?.args, { p_limit: 100 });

  const second = await run();
  assertEquals(second.result.summary.reservations, 0);
  assertEquals(second.fake.called('resource_uploads_forget'), []);
});

Deno.test('a failing removal keeps the reservation and the other steps run', async () => {
  const { run, pending, stored } = world(
    [old('resources', 'u/one.pdf'), old('avatars', 'b.jpg')],
    [{ id: uuid(1), storage_path: 'u/one.pdf' }],
  );
  const { fake, result } = await run({ removeFails: (bucket) => bucket === 'resources' });
  assertEquals(result.ok, false);
  assertEquals(result.summary.failed, 1);
  assertEquals(result.summary.avatars, 1);
  assertEquals(fake.called('resource_uploads_forget'), []);
  assertEquals(pending().length, 1);
  assertEquals(
    stored.map((o) => o.name),
    ['u/one.pdf'],
  );
});

Deno.test('removes watermarked copies only once they are an hour old', async () => {
  const { run, stored } = world([
    old('resources', '_watermarked/r/old.pdf', 2 * HOUR),
    old('resources', '_watermarked/r/new.pdf', HOUR / 2),
    old('resources', 'u/library.pdf', 100 * HOUR),
  ]);
  const { fake, result } = await run();
  assertEquals(result.summary.watermarks, 1);
  assertEquals(fake.called('watermark_leftovers')[0]?.args, {
    p_min_age: '1 hour',
    p_limit: 200,
  });
  assertEquals(
    stored.map((o) => o.name),
    ['_watermarked/r/new.pdf', 'u/library.pdf'],
  );
});
