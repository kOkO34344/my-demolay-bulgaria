import { assert, assertEquals } from '@std/assert';

import { avatarResizeResponseSchema } from '../../contracts/functions.ts';
import { jsquashCodecs, type Codecs } from './codecs.ts';
import { halves, jpeg, withExif } from './fixtures/generate.ts';
import { avatarResizeHandler, type BucketApi } from './flow.ts';
import { imageSize, jpegOrientation, sniff, squareThumbnail, upright } from './image.ts';
import { fitThumbnail, uprightAny } from './photo.ts';

const ENV = {
  DM_ENV: 'local',
  APP_ORIGINS: 'http://localhost:5010',
  CODE_HMAC_PEPPER: 'test-pepper',
};
const USER = '33333333-3333-4333-8333-333333333333';
const OTHER = '44444444-4444-4444-8444-444444444444';
const PATH = `${USER}/avatar/55555555-5555-4555-8555-555555555555.jpg`;

const fixture = (name: string) => Deno.readFile(new URL(`./fixtures/${name}`, import.meta.url));

interface Options {
  file?: Uint8Array | null;
  uploadFails?: boolean;
  refused?: boolean;
}

function world(options: Options) {
  const order: string[] = [];
  const lines: string[] = [];
  const uploads = new Map<string, { bytes: Uint8Array; contentType: string }>();
  const takes: Record<string, unknown>[] = [];
  let decodes = 0;
  const codecs: Codecs = {
    decode(format, bytes) {
      decodes += 1;
      return jsquashCodecs.decode(format, bytes);
    },
    encode: (raster) => jsquashCodecs.encode(raster),
  };
  const bucket = (as: string): BucketApi => ({
    download(path) {
      order.push(`download:${as}:${path}`);
      return Promise.resolve(
        options.file
          ? { data: new Blob([options.file.slice()]), error: null }
          : { data: null, error: { message: 'not found' } },
      );
    },
    upload(path, bytes, { contentType }) {
      order.push(`upload:${as}:${path}`);
      if (options.uploadFails) return Promise.resolve({ data: null, error: { message: 'no' } });
      uploads.set(path, { bytes, contentType });
      return Promise.resolve({ data: {}, error: null });
    },
    remove(paths) {
      order.push(`remove:${as}:${paths.join()}`);
      return Promise.resolve({ data: {}, error: null });
    },
  });
  const handler = avatarResizeHandler(ENV, {
    service: () => ({
      storage: { from: () => bucket('service') },
      rpc(_fn, args) {
        takes.push(args);
        const data = { allowed: !options.refused, resetsAt: '2027-01-05T11:00:00Z' };
        return Promise.resolve({ data, error: null });
      },
    }),
    user: () => ({ storage: { from: () => bucket('user') } }),
    codecs,
    verify: () => Promise.resolve({ sub: USER, role: 'authenticated' }),
    write: (line) => lines.push(line),
  });
  const call = async (path = PATH, bucket?: string) => {
    const response = await handler(
      new Request('http://localhost/avatar-resize', {
        method: 'POST',
        headers: { authorization: 'Bearer secret-jwt' },
        body: JSON.stringify(bucket ? { path, bucket } : { path }),
      }),
    );
    return { status: response.status, body: await response.json() };
  };
  return { call, order, uploads, lines, takes, decodes: () => decodes };
}

const contains = (bytes: Uint8Array, text: string) =>
  new TextDecoder('latin1').decode(bytes).includes(text);

for (const [name, side] of [
  ['photo-gps.jpg', 512],
  ['picture.png', 512],
  ['picture.webp', 512],
] as const) {
  Deno.test(`${name} becomes a square WebP of ${side} pixels`, async () => {
    const file = await fixture(name);
    const w = world({ file });
    const { status, body } = await w.call();
    assertEquals(status, 200, JSON.stringify(body));
    const answer = avatarResizeResponseSchema.parse(body);
    assertEquals([answer.width, answer.height], [side, side]);
    assert(answer.path.startsWith(`${USER}/avatar/`) && answer.path.endsWith('.webp'));
    const copy = w.uploads.get(answer.path)!;
    assertEquals([copy.contentType, sniff(copy.bytes)], ['image/webp', 'webp']);
    assertEquals(answer.bytes, copy.bytes.byteLength);
    assertEquals(imageSize(copy.bytes, 'webp'), { width: side, height: side });
    // Read with the caller's own rights; written and removed only afterwards, in that order.
    assertEquals(w.order, [
      `download:user:${PATH}`,
      `upload:service:${answer.path}`,
      `remove:service:${PATH}`,
    ]);
    assertEquals(
      [w.takes[0]!.p_kind, w.takes[0]!.p_max, w.takes[0]!.p_unit],
      ['avatar', 10, 'hour'],
    );
  });
}

Deno.test('the EXIF block and its GPS position do not reach the copy', async () => {
  const file = await fixture('photo-gps.jpg');
  assert(contains(file, 'Exif'));
  const w = world({ file });
  const { body } = await w.call();
  const copy = w.uploads.get(body.path)!.bytes;
  assert(!contains(copy, 'Exif') && !contains(copy, 'EXIF'));
});

Deno.test('a small picture is cropped to a square and never enlarged', async () => {
  const w = world({ file: await jpeg(halves(120, 80)) });
  const { body } = await w.call();
  assertEquals([body.width, body.height], [80, 80]);
});

Deno.test('a turned phone picture comes out upright', async () => {
  // Stored red left, blue right; orientation 6 means "turn a quarter clockwise": red on top.
  const file = withExif(await jpeg(halves(64, 64), 95), 6);
  assertEquals(jpegOrientation(file), 6);
  const w = world({ file });
  const { body } = await w.call();
  const copy = await jsquashCodecs.decode('webp', w.uploads.get(body.path)!.bytes);
  const red = (x: number, y: number) => copy.data[(y * copy.width + x) * 4]!;
  assert(red(32, 8) > 150 && red(32, 56) < 100, `${red(32, 8)} ${red(32, 56)}`);
});

Deno.test('every orientation puts the stored corner where EXIF says', () => {
  // A 2x2 square with the values 0 1 / 2 3.
  const square = {
    width: 2,
    height: 2,
    data: Uint8Array.from([0, 1, 2, 3].flatMap((v) => [v, v, v, 255])),
  };
  const values = (orientation: number) =>
    [0, 1, 2, 3].map((i) => upright(square, orientation).data[i * 4]);
  assertEquals([1, 2, 3, 4, 5, 6, 7, 8].map(values), [
    [0, 1, 2, 3],
    [1, 0, 3, 2],
    [3, 2, 1, 0],
    [2, 3, 0, 1],
    [0, 2, 1, 3],
    [2, 0, 3, 1],
    [3, 1, 2, 0],
    [1, 3, 0, 2],
  ]);
});

Deno.test('the downscale averages each area and ignores the colour of clear pixels', () => {
  const source = {
    width: 2,
    height: 2,
    data: Uint8Array.from([100, 0, 0, 255, 200, 0, 0, 255, 0, 255, 0, 0, 0, 255, 0, 0]),
  };
  assertEquals([...squareThumbnail(source, 1).data], [150, 0, 0, 128]);
});

Deno.test('more than 16 megapixels is refused before any decoder sees it', async () => {
  const w = world({ file: await fixture('huge-header.png') });
  const { status, body } = await w.call();
  assertEquals([status, body.error.key], [413, 'edgeErrors.errors.imageTooLarge']);
  assertEquals(w.decodes(), 0);
});

for (const [label, file, status, key] of [
  ['a corrupt file', () => fixture('corrupt.jpg'), 422, 'imageUnreadable'],
  [
    'a header with no size',
    () => Promise.resolve(Uint8Array.from([0xff, 0xd8, 0xff, 0xd9])),
    422,
    'imageUnreadable',
  ],
  [
    'another format',
    () => Promise.resolve(new TextEncoder().encode('GIF89a plain')),
    415,
    'imageUnsupported',
  ],
  [
    'a file over 2 MiB',
    () => Promise.resolve(new Uint8Array(2 * 1024 * 1024 + 1)),
    413,
    'imageTooLarge',
  ],
  ['a missing object', () => Promise.resolve(null), 404, 'fileMissing'],
] as const) {
  Deno.test(`${label} answers ${key} and changes nothing`, async () => {
    const w = world({ file: await file() });
    const answer = await w.call();
    assertEquals([answer.status, answer.body.error.key], [status, `edgeErrors.errors.${key}`]);
    assertEquals(w.order, [`download:user:${PATH}`]);
  });
}

Deno.test("another person's picture is never read", async () => {
  const w = world({ file: await fixture('picture.png') });
  const { status } = await w.call(`${OTHER}/avatar/55555555-5555-4555-8555-555555555555.png`);
  assertEquals(status, 403);
  assertEquals(w.order, []);
});

Deno.test('a failed upload leaves the original', async () => {
  const w = world({ file: await fixture('picture.png'), uploadFails: true });
  assertEquals((await w.call()).status, 500);
  assert(!w.order.some((step) => step.startsWith('remove')));
  assert(!w.lines.join().includes('secret-jwt'));
});

Deno.test('over the hourly limit nothing is read', async () => {
  const w = world({ file: await fixture('picture.png'), refused: true });
  assertEquals((await w.call()).status, 429);
  assertEquals(w.order, []);
});

/** The largest allowed upload: 16 megapixels in just under 2 MiB. */
Deno.test('a 16 megapixel JPEG of 2 MiB is resized within the CPU budget', async () => {
  const file = await jpeg(halves(4000, 4000, 40), 70);
  assert(file.byteLength > 1024 * 1024 && file.byteLength <= 2 * 1024 * 1024, `${file.byteLength}`);
  const w = world({ file });
  const started = performance.now();
  const { status } = await w.call();
  const took = performance.now() - started;
  assertEquals(status, 200);
  assert(took < 1500, `${Math.round(took)} ms`);
});

// ---- event and post photos -------------------------------------------------------------------

const EVENT = '66666666-6666-4666-8666-666666666666';
const EVENT_PATH = `events/${EVENT}/77777777-7777-4777-8777-777777777777.jpg`;
const POST_PATH = `${EVENT}/77777777-7777-4777-8777-777777777777.jpg`;

for (const [bucket, path, folder] of [
  ['event-images', EVENT_PATH, `events/${EVENT}/`],
  ['post-photos', POST_PATH, `${EVENT}/`],
] as const) {
  Deno.test(
    `${bucket}: a copy without EXIF, written and removed with the caller's rights`,
    async () => {
      const file = await fixture('photo-gps.jpg');
      assert(contains(file, 'Exif'));
      const w = world({ file });
      const { status, body } = await w.call(path, bucket);
      assertEquals(status, 200, JSON.stringify(body));
      const answer = avatarResizeResponseSchema.parse(body);
      assert(answer.path.startsWith(folder) && answer.path.endsWith('.webp'));
      assert(answer.path !== path);
      const copy = w.uploads.get(answer.path)!;
      assertEquals([copy.contentType, sniff(copy.bytes)], ['image/webp', 'webp']);
      assert(!contains(copy.bytes, 'Exif') && !contains(copy.bytes, 'EXIF'));
      // The service key touches no object: the bucket's own policies decide.
      assertEquals(w.order, [
        `download:user:${path}`,
        `upload:user:${answer.path}`,
        `remove:user:${path}`,
      ]);
      assertEquals([w.takes[0]!.p_kind, w.takes[0]!.p_unit], ['photo', 'hour']);
    },
  );

  Deno.test(`${bucket}: a path of another shape is refused before anything is read`, async () => {
    const w = world({ file: await fixture('photo-gps.jpg') });
    for (const bad of [
      PATH,
      `${folder}../x.jpg`,
      `${folder}a/b.jpg`,
      `${folder}not-a-uuid.jpg`,
      `${folder}77777777-7777-4777-8777-777777777777.gif`,
    ]) {
      const { status } = await w.call(bad, bucket);
      assertEquals(status, 403, bad);
    }
    assertEquals(w.order, []);
  });
}

Deno.test(
  'a photo keeps its whole picture, never enlarged, and is cut to 1600 pixels',
  async () => {
    const small = world({ file: await jpeg(halves(120, 80)) });
    const a = await small.call(EVENT_PATH, 'event-images');
    assertEquals([a.body.width, a.body.height], [120, 80]);
    const big = world({ file: await jpeg(halves(3200, 1600)) });
    const b = await big.call(EVENT_PATH, 'event-images');
    assertEquals([b.body.width, b.body.height], [1600, 800]);
  },
);

Deno.test('a turned phone photo comes out upright and not square', async () => {
  const file = withExif(await jpeg(halves(96, 64), 95), 6);
  const w = world({ file });
  const { body } = await w.call(POST_PATH, 'post-photos');
  assertEquals([body.width, body.height], [64, 96]);
});

Deno.test('every orientation of a non-square raster', () => {
  // 3x2: 0 1 2 / 3 4 5
  const raster = {
    width: 3,
    height: 2,
    data: Uint8Array.from([0, 1, 2, 3, 4, 5].flatMap((v) => [v, v, v, 255])),
  };
  const out = (orientation: number) => {
    const r = uprightAny(raster, orientation);
    return [
      r.width,
      r.height,
      ...Array.from({ length: r.width * r.height }, (_, i) => r.data[i * 4]),
    ];
  };
  assertEquals(out(1), [3, 2, 0, 1, 2, 3, 4, 5]);
  assertEquals(out(3), [3, 2, 5, 4, 3, 2, 1, 0]);
  assertEquals(out(6), [2, 3, 3, 0, 4, 1, 5, 2]);
  assertEquals(out(8), [2, 3, 2, 5, 1, 4, 0, 3]);
});

Deno.test('fitThumbnail averages and does nothing to a picture already small enough', () => {
  const source = { width: 2, height: 1, data: Uint8Array.from([100, 0, 0, 255, 200, 0, 0, 255]) };
  assertEquals(fitThumbnail(source, 5), source);
  assertEquals([...fitThumbnail(source, 1).data], [150, 0, 0, 255]);
});

Deno.test('a photo over its bucket limit is refused', async () => {
  const w = world({ file: new Uint8Array(2 * 1024 * 1024 + 1) });
  const { status } = await w.call(EVENT_PATH, 'event-images');
  assertEquals(status, 413);
});

Deno.test(
  'a photo the caller may not write is not kept: the failed upload leaves the original',
  async () => {
    const w = world({ file: await fixture('photo-gps.jpg'), uploadFails: true });
    const { status } = await w.call(EVENT_PATH, 'event-images');
    assertEquals(status, 500);
    assert(!w.order.some((line) => line.startsWith('remove')));
  },
);
