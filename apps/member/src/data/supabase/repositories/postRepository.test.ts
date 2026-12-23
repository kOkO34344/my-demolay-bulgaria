import { afterEach, describe, expect, it, vi } from 'vitest';

import { announcementViewDbSchema } from '@db/contracts/content';

import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/data/errors';
import { deriveRequestId, idempotent, withRequestId } from '@/data/requestId';
import type { AnnouncementInput, PostPhoto } from '@/domain';

import { createFakeSupabase, fail, functionHttpError } from '../testing/fakeClient';
import { contractFixture, subjectFixture, uuid } from '../testing/fixtures';
import { createSupabasePostRepository } from './postRepository';

afterEach(() => vi.restoreAllMocks());

const POST_ID = uuid(500);
const AUTHOR_ID = uuid(1);
const NOW = '2026-12-21T10:00:00.000Z';
const LATER = '2026-12-21T11:00:00.000Z';
const text = (en: string, bg: string = en) => ({ en, bg });

function postFixture(overrides: Record<string, unknown> = {}) {
  return contractFixture(announcementViewDbSchema, {
    id: POST_ID,
    status: 'draft',
    audience: { scope: 'national', chapterIds: [], visibility: 'all_members' },
    chapterId: null,
    pinned: false,
    translations: { en: { title: 'Hello', summary: 's', body: 'b' } },
    translationStatus: { en: 'reviewed', bg: 'missing' },
    authorId: AUTHOR_ID,
    createdAt: NOW,
    updatedAt: NOW,
    submittedAt: null,
    publishedAt: null,
    archivedAt: null,
    reviewerId: null,
    reviewNote: null,
    attachments: [],
    relatedIds: [],
    photos: [],
    publicMirror: { requested: false, approvedBy: null, approvedAt: null },
    author: { id: AUTHOR_ID, displayName: text('Author'), avatarUrl: `${AUTHOR_ID}/avatar/a.jpg` },
    reviewer: null,
    chapterName: null,
    isRead: false,
    publicState: 'off',
    publicApprover: null,
    canApprovePublic: false,
    ...overrides,
  });
}

const photoRow = (n: number, overrides: Record<string, unknown> = {}) => ({
  id: uuid(900 + n),
  storagePath: `${POST_ID}/${uuid(900 + n)}.png`,
  width: 800,
  height: 600,
  alt: text('A', 'Б'),
  ...overrides,
});

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const newPhoto = (id: string): PostPhoto => ({
  id,
  src: PNG,
  width: 640,
  height: 480,
  alt: text('New', 'Нова'),
});

const INPUT: AnnouncementInput = {
  translations: { en: { title: 'Hello', summary: 's', body: 'b' } },
  audience: { scope: 'national', chapterIds: [], visibility: 'all_members' },
  pinned: false,
  attachments: [],
  relatedIds: [],
  photos: [],
  publicMirror: false,
};

describe('posts.list and listManaged', () => {
  it('sends only known query keys and always a feed, and maps the view', async () => {
    const fake = createFakeSupabase({
      rpc: {
        list_posts: {
          items: [postFixture({ photos: [photoRow(1)] })],
          total: 1,
        },
      },
    });
    const [post] = await createSupabasePostRepository(fake.deps).list({
      search: ' tea ',
      unreadOnly: true,
      limit: 5,
    });
    const [call] = fake.rpcCalls('list_posts');
    expect(call?.args).toEqual({
      p_query: {
        feed: 'all',
        unreadOnly: true,
        search: 'tea',
        limit: 5,
        page: 1,
        pageSize: 5,
      },
    });
    expect(post?.photos[0]?.src).toMatch(/^https:\/\/fake\.test\//);
    expect(post?.photos[0]?.storagePath).toBe(photoRow(1).storagePath);
    expect(post?.author.avatarUrl).toMatch(/^https:\/\/fake\.test\//);
    expect(post?.translations.bg).toBeUndefined();
  });

  it('loops 100-row pages until total and stops at the total', async () => {
    const page = (n: number, count: number) =>
      Array.from({ length: count }, (_, i) => postFixture({ id: uuid(1000 + n * 100 + i) }));
    const fake = createFakeSupabase({
      rpc: {
        list_posts: (args: Record<string, unknown>) => {
          const query = args.p_query as { page: number };
          return { items: page(query.page, query.page < 3 ? 100 : 20), total: 220 };
        },
      },
    });
    const items = await createSupabasePostRepository(fake.deps).list({});
    expect(items).toHaveLength(220);
    expect(
      fake.rpcCalls('list_posts').map((c) => (c.args.p_query as { page: number }).page),
    ).toEqual([1, 2, 3]);
    expect((fake.rpcCalls('list_posts')[0]?.args.p_query as { pageSize: number }).pageSize).toBe(
      100,
    );
  });

  it('listManaged sends no feed and keeps only what the subject manages', async () => {
    const mine = postFixture({ id: uuid(501), status: 'published', authorId: AUTHOR_ID });
    const others = postFixture({ id: uuid(502), status: 'published', authorId: uuid(9) });
    const fake = createFakeSupabase({
      rpc: {
        list_posts: { items: [mine, others], total: 2 },
        my_subject: subjectFixture(),
      },
    });
    const items = await createSupabasePostRepository(fake.deps).listManaged({
      status: 'all',
      authoredByMe: true,
    });
    expect(fake.rpcCalls('list_posts')[0]?.args.p_query).toEqual({
      status: 'all',
      authoredByMe: true,
      page: 1,
      pageSize: 100,
    });
    expect(items.map((p) => p.id)).toEqual([mine.id]);
  });
});

describe('posts.get and errors', () => {
  it('a malformed id is NotFoundError without a call', async () => {
    const fake = createFakeSupabase();
    await expect(createSupabasePostRepository(fake.deps).get('ann-1')).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(fake.rpcCalls()).toHaveLength(0);
  });

  it('maps account_inactive to ForbiddenError', async () => {
    const fake = createFakeSupabase({
      rpc: {
        get_post: fail({
          code: 'PT403',
          message: 'dbCore.errors.forbidden',
          details: null,
          hint: 'account_inactive',
        }),
      },
    });
    const error = await createSupabasePostRepository(fake.deps)
      .get(POST_ID)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ForbiddenError);
    expect((error as ForbiddenError).reason).toBe('account_inactive');
  });

  it('drops a photo the reader cannot sign to an empty src', async () => {
    const fake = createFakeSupabase({
      rpc: { get_post: postFixture({ photos: [photoRow(1)] }) },
      storage: { signedUrl: () => null },
    });
    const post = await createSupabasePostRepository(fake.deps).get(POST_ID);
    expect(post.photos[0]?.src).toBe('');
  });
});

describe('post photos: the clean copy (avatar-resize with a bucket)', () => {
  const build = (answer: () => unknown) =>
    createFakeSupabase({
      env: { functionsEnabled: true },
      rpc: {
        create_post: postFixture(),
        update_post: (args: Record<string, unknown>) => {
          const photos = (args.p_input as { photos: unknown[] }).photos;
          return postFixture({ updatedAt: LATER, photos: photos.map((_, i) => photoRow(i + 1)) });
        },
      },
      functions: { 'avatar-resize': answer },
    });
  const create = (fake: ReturnType<typeof build>) =>
    createSupabasePostRepository(fake.deps).create({ ...INPUT, photos: [newPhoto(uuid(31))] });

  it('stores the path and size of the copy the function made', async () => {
    const copy = `${POST_ID}/copy.webp`;
    const fake = build(() => ({ path: copy, width: 640, height: 480, bytes: 100 }));
    await create(fake);
    const stored = (fake.rpcCalls('update_post')[0]?.args.p_input as { photos: unknown[] }).photos;
    expect(stored).toMatchObject([{ storagePath: copy, width: 640, height: 480 }]);
    expect(fake.calls.find((c) => c.kind === 'function')).toMatchObject({
      body: { bucket: 'post-photos' },
    });
  });

  it('removes the upload and stops when the function refuses the picture', async () => {
    const fake = build(() =>
      functionHttpError(422, { error: { status: 422, key: 'edgeErrors.errors.imageUnreadable' } }),
    );
    await expect(create(fake)).rejects.toBeInstanceOf(ValidationError);
    expect(fake.rpcCalls('update_post')).toEqual([]);
    expect(fake.calls.some((c) => c.kind === 'storage' && c.method === 'remove')).toBe(true);
  });
});

describe('posts.create', () => {
  it('creates without photos, uploads, then updates with the derived request id', async () => {
    const base = uuid(77);
    const photoId = uuid(31);
    const fake = createFakeSupabase({
      rpc: {
        create_post: postFixture(),
        update_post: (args: Record<string, unknown>) => {
          const photos = (args.p_input as { photos: Array<{ storagePath: string }> }).photos;
          return postFixture({ updatedAt: LATER, photos: photos.map((_, i) => photoRow(i + 1)) });
        },
      },
    });
    const created = await withRequestId(base, () =>
      createSupabasePostRepository(fake.deps).create({ ...INPUT, photos: [newPhoto(photoId)] }),
    );
    expect(created.photos).toHaveLength(1);
    const order = fake.calls
      .filter((c) => c.kind === 'rpc' || (c.kind === 'storage' && c.method === 'upload'))
      .map((c) => (c.kind === 'rpc' ? c.name : 'upload'));
    expect(order).toEqual(['create_post', 'upload', 'update_post']);

    const [create] = fake.rpcCalls('create_post');
    expect(create?.args.p_request_id).toBe(base);
    expect((create?.args.p_input as { photos: unknown[] }).photos).toEqual([]);
    expect(JSON.stringify(create?.args)).not.toContain('data:');

    const upload = fake.calls.find((c) => c.kind === 'storage' && c.method === 'upload');
    const path = (upload as { args: [string] }).args[0];
    expect(path).toMatch(new RegExp(`^${POST_ID}/[0-9a-f-]{36}\\.png$`));

    const [update] = fake.rpcCalls('update_post');
    expect(update?.args.p_request_id).toBe(deriveRequestId(base, 'photos'));
    expect(update?.args.p_expected_updated_at).toBe(NOW);
    const sent = (update?.args.p_input as { photos: Array<Record<string, unknown>> }).photos;
    expect(sent[0]).toMatchObject({ storagePath: path, width: 640, height: 480 });
    expect(JSON.stringify(update?.args)).not.toContain('data:');
  });

  it('reports the stored draft before the photo step, so a failure there is saved again as an update', async () => {
    const fake = createFakeSupabase({
      rpc: { create_post: postFixture() },
      storage: { upload: () => fail(new Error('Failed to fetch')) },
    });
    const drafts: string[] = [];
    await expect(
      createSupabasePostRepository(fake.deps).create(
        { ...INPUT, photos: [newPhoto(uuid(31))] },
        { onDraft: (id) => drafts.push(id) },
      ),
    ).rejects.toThrow();
    expect(drafts).toEqual([POST_ID]);
    expect(fake.rpcCalls('update_post')).toEqual([]);
  });

  it('makes one call when there are no photos or attachments', async () => {
    const fake = createFakeSupabase({ rpc: { create_post: postFixture() } });
    await idempotent(() => createSupabasePostRepository(fake.deps).create(INPUT));
    expect(fake.rpcCalls().map((c) => c.name)).toEqual(['create_post']);
    expect(fake.rpcCalls('create_post')[0]?.args.p_request_id).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('posts.update', () => {
  it('passes p_expected_updated_at from the options and never re-uploads a saved photo', async () => {
    const saved = photoRow(1);
    const fake = createFakeSupabase({
      rpc: {
        get_post: postFixture({ photos: [saved, photoRow(2)] }),
        update_post: postFixture({ updatedAt: LATER, photos: [saved] }),
      },
    });
    const base = uuid(78);
    await withRequestId(base, () =>
      createSupabasePostRepository(fake.deps).update(
        POST_ID,
        {
          ...INPUT,
          photos: [
            {
              id: saved.id,
              storagePath: saved.storagePath,
              src: 'https://fake.test/x',
              width: 800,
              height: 600,
              alt: saved.alt,
            },
          ],
        },
        { expectedUpdatedAt: LATER },
      ),
    );
    const [update] = fake.rpcCalls('update_post');
    expect(update?.args.p_expected_updated_at).toBe(LATER);
    expect(update?.args.p_request_id).toBe(base);
    expect(fake.calls.some((c) => c.kind === 'storage' && c.method === 'upload')).toBe(false);
    const removes = fake.calls.filter((c) => c.kind === 'storage' && c.method === 'remove');
    expect(removes).toHaveLength(1);
    expect((removes[0] as { args: [string[]] }).args[0]).toEqual([photoRow(2).storagePath]);
  });

  it('reads the post for p_expected_updated_at when no option is given', async () => {
    const fake = createFakeSupabase({
      rpc: { get_post: postFixture(), update_post: postFixture() },
    });
    await createSupabasePostRepository(fake.deps).update(POST_ID, INPUT);
    expect(fake.rpcCalls('update_post')[0]?.args.p_expected_updated_at).toBe(NOW);
  });

  it('maps PT409 stale to ConflictError(postsDb.errors.stale)', async () => {
    const fake = createFakeSupabase({
      rpc: {
        get_post: postFixture(),
        update_post: fail({
          code: 'PT409',
          message: 'postsDb.errors.stale',
          details: null,
          hint: null,
        }),
      },
    });
    const error = await createSupabasePostRepository(fake.deps)
      .update(POST_ID, INPUT, { expectedUpdatedAt: LATER })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictError);
    expect((error as ConflictError).reasonKey).toBe('postsDb.errors.stale');
  });

  it('removes what it uploaded when the update fails', async () => {
    const fake = createFakeSupabase({
      rpc: {
        get_post: postFixture(),
        update_post: fail({
          code: 'PT409',
          message: 'postsDb.errors.stale',
          details: null,
          hint: null,
        }),
      },
    });
    await createSupabasePostRepository(fake.deps)
      .update(POST_ID, { ...INPUT, photos: [newPhoto(uuid(5))] })
      .catch(() => undefined);
    const upload = fake.calls.find((c) => c.kind === 'storage' && c.method === 'upload');
    const remove = fake.calls.find((c) => c.kind === 'storage' && c.method === 'remove');
    expect((remove as { args: [string[]] }).args[0]).toEqual([
      (upload as { args: [string] }).args[0],
    ]);
  });

  it('refuses a photo that is neither saved nor a data URL', async () => {
    const fake = createFakeSupabase({ rpc: { get_post: postFixture() } });
    await expect(
      createSupabasePostRepository(fake.deps).update(POST_ID, {
        ...INPUT,
        photos: [{ ...newPhoto(uuid(5)), src: 'https://elsewhere.test/x.png' }],
      }),
    ).rejects.toBeInstanceOf(ValidationError);
  });
});

describe('posts workflow and markRead', () => {
  it.each([
    ['submit', 'submit_post'],
    ['withdraw', 'withdraw_post'],
    ['publish', 'publish_post'],
    ['archive', 'archive_post'],
    ['restore', 'restore_post'],
    ['approvePublic', 'approve_post_public'],
  ] as const)('%s calls %s with p_id and the request id', async (method, rpc) => {
    const fake = createFakeSupabase({ rpc: { [rpc]: postFixture({ status: 'published' }) } });
    const id = uuid(79);
    const post = await withRequestId(id, () =>
      createSupabasePostRepository(fake.deps)[method](POST_ID),
    );
    expect(post.status).toBe('published');
    expect(fake.rpcCalls(rpc)[0]?.args).toEqual({ p_id: POST_ID, p_request_id: id });
  });

  it('returnToDraft sends p_note before the request id', async () => {
    const fake = createFakeSupabase({ rpc: { return_post: postFixture() } });
    await withRequestId(uuid(80), () =>
      createSupabasePostRepository(fake.deps).returnToDraft(POST_ID, 'Please fix'),
    );
    expect(Object.keys(fake.rpcCalls('return_post')[0]?.args ?? {})).toEqual([
      'p_id',
      'p_note',
      'p_request_id',
    ]);
  });

  it('markRead calls mark_post_read and resolves to nothing', async () => {
    const fake = createFakeSupabase({ rpc: { mark_post_read: null } });
    await expect(
      createSupabasePostRepository(fake.deps).markRead(POST_ID),
    ).resolves.toBeUndefined();
    expect(fake.rpcCalls('mark_post_read')[0]?.args).toEqual({ p_id: POST_ID });
  });

  it('getRelated maps the list', async () => {
    const fake = createFakeSupabase({ rpc: { get_related_posts: [postFixture()] } });
    const items = await createSupabasePostRepository(fake.deps).getRelated(POST_ID);
    expect(items).toHaveLength(1);
  });
});
