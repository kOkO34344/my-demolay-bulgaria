import { assert, assertEquals, assertStringIncludes } from '@std/assert';

import { resourceDownloadResponseSchema } from '../../contracts/functions.ts';
import { samplePdf } from './fixtures/generate.ts';
import {
  publicUrl,
  resourceDownloadHandler,
  RITUAL_MAX_BYTES,
  type BucketApi,
  type FileEntry,
  type ServiceClient,
} from './flow.ts';
import { readPages } from './testing/pdfText.ts';
import type { RpcClient } from '../_shared/core/signupCounters.ts';

const ENV = {
  DM_ENV: 'local',
  APP_ORIGINS: 'http://localhost:5010',
  CODE_HMAC_PEPPER: 'test-pepper',
};
const NOW = Date.parse('2027-01-05T10:00:00Z');
const USER = '33333333-3333-4333-8333-333333333333';
const RESOURCE = '22222222-2222-4222-8222-222222222222';
const PATH = 'national/44444444-4444-4444-8444-444444444444/55555555.pdf';

const grant = {
  resourceId: RESOURCE,
  bucket: 'resources',
  path: PATH,
  fileName: 'Ритуал "1" & бележки.pdf',
  contentType: 'application/pdf',
  fileSize: 2000,
  watermark: true,
  reader: { id: USER, displayName: { en: 'Ivan Petrov', bg: 'Иван Петров' }, avatarUrl: null },
  requestedAt: '2027-01-05T10:00:00+00:00',
};

interface Options {
  grant?: Record<string, unknown>;
  sqlError?: { code: string; message: string };
  language?: string;
  object?: Uint8Array | null;
  uploadFails?: boolean;
  refused?: boolean;
  existing?: FileEntry[];
}

async function world(options: Options = {}) {
  const lines: string[] = [];
  const signed: string[] = [];
  const downloads: string[] = [];
  const removed: string[] = [];
  const uploads = new Map<string, Uint8Array>();
  const calls: { fn: string; args: Record<string, unknown>; as: string }[] = [];
  const object = options.object === undefined ? await samplePdf(2) : options.object;

  const bucket: BucketApi = {
    createSignedUrl(path, seconds) {
      signed.push(path);
      assertEquals(seconds, 60);
      const signedUrl = `http://kong:8000/storage/v1/object/sign/resources/${path}?token=signed-secret`;
      return Promise.resolve({ data: { signedUrl }, error: null });
    },
    download(path) {
      downloads.push(path);
      return Promise.resolve(
        object
          ? { data: new Blob([object.slice()]), error: null }
          : { data: null, error: { message: 'not found' } },
      );
    },
    upload(path, body) {
      if (options.uploadFails) return Promise.resolve({ data: null, error: { message: 'full' } });
      uploads.set(path, body);
      return Promise.resolve({ data: {}, error: null });
    },
    remove(paths) {
      removed.push(...paths);
      return Promise.resolve({ data: {}, error: null });
    },
    list() {
      return Promise.resolve({ data: options.existing ?? [], error: null });
    },
  };
  const service: ServiceClient = {
    storage: {
      from(name) {
        assertEquals(name, 'resources');
        return bucket;
      },
    },
    rpc(fn, args) {
      calls.push({ fn, args, as: 'service' });
      const data =
        fn === 'service_counter_take'
          ? { allowed: !options.refused, resetsAt: '2027-01-05T11:00:00Z' }
          : (options.language ?? 'bg');
      return Promise.resolve({ data, error: null });
    },
  };
  const user: RpcClient = {
    rpc(fn, args) {
      calls.push({ fn, args, as: 'user' });
      return Promise.resolve(
        options.sqlError
          ? { data: null, error: options.sqlError }
          : { data: { ...grant, ...options.grant }, error: null },
      );
    },
  };
  const handler = resourceDownloadHandler(ENV, {
    service: () => service,
    user: () => user,
    verify: (jwt) => Promise.resolve(jwt === 'good' ? { sub: USER, role: 'authenticated' } : null),
    now: () => NOW,
    write: (line) => lines.push(line),
  });
  const call = async (jwt: string | null = 'good', headers: Record<string, string> = {}) => {
    const response = await handler(
      new Request('http://kong:8000/resource-download', {
        method: 'POST',
        headers: { ...(jwt && { authorization: `Bearer ${jwt}` }), ...headers },
        body: JSON.stringify({ resourceId: RESOURCE }),
      }),
    );
    return { status: response.status, body: await response.json() };
  };
  return { call, calls, signed, downloads, removed, uploads, lines, object };
}

Deno.test('a file without a watermark gets a short signed URL of the stored object', async () => {
  const w = await world({ grant: { watermark: false, contentType: 'image/png' } });
  const { status, body } = await w.call();
  assertEquals(status, 200);
  const answer = resourceDownloadResponseSchema.parse(body);
  assertEquals(answer.watermarkedFor, null);
  assertEquals([answer.contentType, answer.fileSize], ['image/png', 2000]);
  assertEquals(w.signed, [PATH]);
  assertEquals(w.downloads, []);
  // The name is cleaned and encoded: nothing of it becomes part of the query.
  const url = new URL(answer.url);
  assertEquals(url.searchParams.get('download'), 'Ритуал 1 бележки.pdf');
  assertEquals(url.searchParams.get('token'), 'signed-secret');
  assertEquals([...url.searchParams.keys()], ['token', 'download']);
  const take = w.calls.find((call) => call.fn === 'service_counter_take')!;
  assertEquals([take.args.p_kind, take.args.p_max, take.args.p_unit], ['download', 30, 'hour']);
  assertEquals(w.calls.find((c) => c.fn === 'request_resource_download')!.as, 'user');
});

for (const [language, name] of [
  ['bg', 'Иван Петров'],
  ['en', 'Ivan Petrov'],
] as const) {
  Deno.test(`a ritual is a copy with the reader's name in ${language}`, async () => {
    const w = await world({ language });
    const { status, body } = await w.call();
    assertEquals(status, 200);
    const answer = resourceDownloadResponseSchema.parse(body);
    assertEquals(answer.watermarkedFor, { en: 'Ivan Petrov', bg: 'Иван Петров' });
    const [[path, bytes]] = [...w.uploads] as [[string, Uint8Array]];
    assert(path.startsWith(`_watermarked/${USER}/`) && path.endsWith('.pdf'));
    assertEquals(w.signed, [path]);
    assertEquals([answer.contentType, answer.fileSize], ['application/pdf', bytes.byteLength]);
    for (const page of await readPages(bytes)) {
      assertStringIncludes(page.text, `${name} · 2027-01-05 · `);
    }
  });
}

Deno.test("the reader's own copies older than ten minutes go first", async () => {
  const w = await world({
    existing: [
      { name: 'old.pdf', created_at: '2027-01-05T09:49:00Z' },
      { name: 'new.pdf', created_at: '2027-01-05T09:55:00Z' },
    ],
  });
  assertEquals((await w.call()).status, 200);
  assertEquals(w.removed, [`_watermarked/${USER}/old.pdf`]);
});

const refusals: [string, Options, number, string][] = [
  ['not a PDF by type', { grant: { contentType: 'image/png' } }, 422, 'ritualNotPdf'],
  [
    'not a PDF by content',
    { object: new TextEncoder().encode('hello there') },
    422,
    'ritualNotPdf',
  ],
  ['too large by record', { grant: { fileSize: RITUAL_MAX_BYTES + 1 } }, 413, 'ritualTooLarge'],
  ['too large in storage', { object: new Uint8Array(RITUAL_MAX_BYTES + 1) }, 413, 'ritualTooLarge'],
  [
    'unreadable',
    { object: new TextEncoder().encode('%PDF-1.7\nnothing') },
    422,
    'ritualUnreadable',
  ],
  ['missing in storage', { object: null }, 404, 'fileMissing'],
  ['not storable', { uploadFails: true }, 500, 'serverError'],
  ['over the hourly limit', { refused: true }, 429, 'rateLimited'],
];

for (const [label, options, status, key] of refusals) {
  Deno.test(`a ritual ${label} answers ${key} with no URL and no bytes`, async () => {
    const w = await world(options);
    const answer = await w.call();
    assertEquals(answer.status, status);
    assertEquals(answer.body.error.key, `edgeErrors.errors.${key}`);
    assert(!('url' in answer.body));
    assertEquals(w.signed, []);
    assertEquals(w.uploads.size, 0);
  });
}

for (const [label, code, message, status] of [
  ['an archived', 'PT403', 'dbCore.errors.forbidden', 403],
  ['a hidden or missing', 'PT404', 'dbCore.errors.notFound', 404],
] as const) {
  Deno.test(`${label} resource passes the database answer through`, async () => {
    const w = await world({ sqlError: { code, message } });
    const answer = await w.call();
    assertEquals([answer.status, answer.body.error.key], [status, message]);
    assertEquals([w.signed, w.downloads, [...w.uploads]], [[], [], []]);
  });
}

for (const [label, change] of [
  ['another bucket', { bucket: 'avatars' }],
  ['a climbing path', { path: 'national/../../secret.pdf' }],
  ['an absolute path', { path: '/national/a.pdf' }],
  ['a query in the path', { path: 'national/a.pdf?x=1' }],
  ['a copy of another reader', { path: `_watermarked/${RESOURCE}/a.pdf` }],
] as const) {
  Deno.test(`${label} is never signed`, async () => {
    const w = await world({ grant: { ...change, watermark: false } });
    assertEquals((await w.call()).status, 500);
    assertEquals(w.signed, []);
  });
}

Deno.test('without a person nothing is asked of the database', async () => {
  for (const jwt of [null, 'forged']) {
    const w = await world();
    assertEquals((await w.call(jwt)).status, 401);
    assertEquals(w.calls, []);
  }
});

Deno.test('the logs hold no URL, key, name or path', async () => {
  for (const options of [{}, { uploadFails: true }, { grant: { watermark: false } }]) {
    const w = await world(options);
    await w.call();
    const logs = w.lines.join('\n');
    assert(logs.length > 0);
    for (const secret of [
      'signed-secret',
      'token=',
      'good',
      'Иван',
      'Ivan',
      'national/',
      '_watermarked',
    ]) {
      assert(!logs.includes(secret), `${secret} in ${logs}`);
    }
  }
});

Deno.test("only the local gateway's address is replaced by the caller's", () => {
  const req = new Request('http://kong:8000/', {
    headers: { 'x-forwarded-host': '127.0.0.1', 'x-forwarded-port': '54321' },
  });
  assertEquals(
    publicUrl('http://kong:8000/a?token=t', req).toString(),
    'http://127.0.0.1:54321/a?token=t',
  );
  const hosted = 'https://abc.supabase.co/a?token=t';
  assertEquals(publicUrl(hosted, req).toString(), hosted);
});
