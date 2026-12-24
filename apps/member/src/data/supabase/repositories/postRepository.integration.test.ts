/// <reference types="node" />
/**
 * M4a.6 integration test: posts against the local full stack (`npm run test:integration -- post`).
 * Signs in as the fixture personas and runs the real adapter, so SQL, RLS and Storage decide.
 */
import { afterAll, describe, expect, it } from 'vitest';

import { ConflictError, ForbiddenError, NotFoundError } from '@/data/errors';
import type { Repositories } from '@/data/repositories';
import { idempotent, newRequestId, withRequestId } from '@/data/requestId';
import type { AnnouncementInput } from '@/domain';
import { e2eCredentials, personaTable, stackEnv } from '@/test/stack/env';

import { createSupabaseClient, createSwitchableStorage } from '../client';
import { createSupabaseRepositories } from '../index';
import type { SupabaseDeps } from '../rpc';
import { createUrlSigner } from '../storage';

const CH1 = 'c0a00000-0000-4000-8000-000000000001';
const CH2 = 'c0a00000-0000-4000-8000-000000000002';

/** A 1x1 PNG. Storage checks the declared type and size, not the pixels. */
const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const open: SupabaseDeps[] = [];
const signers = new Map<string, SupabaseDeps>();

async function signIn(key: string): Promise<Repositories> {
  const record = personaTable()[key];
  if (!record) throw new Error(`unknown persona ${key}`);
  const env = stackEnv();
  const storage = createSwitchableStorage();
  const client = createSupabaseClient(
    { supabaseUrl: env.SUPABASE_URL, supabaseAnonKey: env.SUPABASE_ANON_KEY },
    { storage, autoRefreshToken: false },
  );
  const deps: SupabaseDeps = {
    client,
    env: { contractCheck: true, functionsEnabled: false },
    storage,
    signer: createUrlSigner(client),
  };
  open.push(deps);
  signers.set(key, deps);
  const repositories = createSupabaseRepositories(deps);
  await repositories.auth.login({
    username: record.email,
    password: e2eCredentials().password,
    remember: true,
  });
  await deps.client.rpc('onboarding_skip');
  return repositories;
}

afterAll(() => {
  for (const deps of open) deps.signer.dispose();
});

let counter = 0;
const run = Date.now().toString(36);
function title(label: string): string {
  counter += 1;
  return `${label} ${run}-${counter}`;
}

function input(name: string, overrides: Partial<AnnouncementInput> = {}): AnnouncementInput {
  return {
    translations: {
      en: { title: name, summary: 'A summary.', body: 'The text.' },
      bg: { title: `${name} (bg)`, summary: 'Резюме.', body: 'Текстът.' },
    },
    audience: { scope: 'chapter', chapterIds: [CH1], visibility: 'all_members' },
    pinned: false,
    attachments: [],
    relatedIds: [],
    photos: [],
    publicMirror: false,
    ...overrides,
  };
}

const photo = (id: string) => ({
  id,
  src: PNG,
  width: 1,
  height: 1,
  alt: { en: 'A pixel', bg: 'Пиксел' },
});

describe('posts lifecycle', () => {
  it('officer drafts with a photo and submits, chairman returns, officer resubmits, chairman publishes, member reads', async () => {
    const officer = await signIn('u-officer');
    const chairman = await signIn('u-advisor');
    const member = await signIn('u-member');
    const parent = await signIn('u-parent');
    const name = title('Lifecycle');

    const draft = await idempotent(() =>
      officer.posts.create(input(name, { photos: [photo(newRequestId())] })),
    );
    expect(draft.status).toBe('draft');
    expect(draft.photos).toHaveLength(1);
    expect(draft.photos[0]?.storagePath).toMatch(new RegExp(`^${draft.id}/[0-9a-f-]{36}\\.png$`));
    expect(draft.photos[0]?.src).toMatch(/^https?:\/\//);
    // The member cannot see a draft; the author can.
    await expect(member.posts.get(draft.id)).rejects.toBeInstanceOf(NotFoundError);

    const submitted = await idempotent(() => officer.posts.submit(draft.id));
    expect(submitted.status).toBe('submitted');

    const returned = await idempotent(() => chairman.posts.returnToDraft(draft.id, 'Add the date'));
    expect(returned).toMatchObject({ status: 'draft', reviewNote: 'Add the date' });
    expect((await officer.posts.get(draft.id)).reviewNote).toBe('Add the date');

    await idempotent(() => officer.posts.submit(draft.id));
    const published = await idempotent(() => chairman.posts.publish(draft.id));
    expect(published.status).toBe('published');

    const feed = await member.posts.list({ feed: 'chapter' });
    const seen = feed.find((p) => p.id === draft.id);
    expect(seen).toBeDefined();
    expect(seen?.isRead).toBe(false);
    const url = seen?.photos[0]?.src ?? '';
    const image = await fetch(url);
    expect(image.status).toBe(200);
    expect(image.headers.get('content-type')).toContain('image/png');

    await member.posts.markRead(draft.id);
    expect((await member.posts.get(draft.id)).isRead).toBe(true);
    // A parent of a child in the chapter reads the same feed.
    expect((await parent.posts.get(draft.id)).id).toBe(draft.id);

    const pinned = await idempotent(() =>
      chairman.posts.update(
        draft.id,
        { ...input(name), photos: published.photos, pinned: true },
        { expectedUpdatedAt: published.updatedAt },
      ),
    );
    expect(pinned.pinned).toBe(true);
    expect((await member.posts.list({ pinnedOnly: true })).map((p) => p.id)).toContain(draft.id);
    expect((await idempotent(() => chairman.posts.archive(draft.id))).status).toBe('archived');
    expect((await member.posts.list()).map((p) => p.id)).not.toContain(draft.id);
    expect((await idempotent(() => chairman.posts.restore(draft.id))).status).toBe('draft');
  });

  it('replaying a request id returns the same post, and a stale write is a conflict', async () => {
    const officer = await signIn('u-officer');
    const id = newRequestId();
    const first = await withRequestId(id, () => officer.posts.create(input(title('Replay'))));
    const again = await withRequestId(id, () => officer.posts.create(input(title('Replay'))));
    expect(again.id).toBe(first.id);

    const stale = first.updatedAt;
    await idempotent(() =>
      officer.posts.update(first.id, input(title('Replay edit')), { expectedUpdatedAt: stale }),
    );
    const error = await idempotent(() =>
      officer.posts.update(first.id, input(title('Replay late')), { expectedUpdatedAt: stale }),
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictError);
    expect((error as ConflictError).reasonKey).toBe('postsDb.errors.stale');
  });

  it('sends only known query keys: every filter runs without a validation error', async () => {
    const member = await signIn('u-member');
    await expect(
      member.posts.list({
        feed: 'all',
        search: 'a',
        unreadOnly: true,
        pinnedOnly: false,
        limit: 10,
      }),
    ).resolves.toBeDefined();
    const chairman = await signIn('u-advisor');
    await expect(
      chairman.posts.listManaged({
        status: 'all',
        scope: 'all',
        chapterId: CH1,
        search: 'a',
        authoredByMe: false,
        awaitingMyReview: true,
      }),
    ).resolves.toBeDefined();
  });
});

describe('posts audiences and visibility', () => {
  it('a national post is read by a member; a multi-chapter post only by its chapters', async () => {
    const national = await signIn('u-national-officer');
    const member = await signIn('u-member');
    const treasurer = await signIn('u-treasurer');
    const other = await signIn('x-ch2-chairman');
    const nationalName = title('National');
    const nationalPost = await idempotent(() =>
      national.posts.create(
        input(nationalName, {
          audience: { scope: 'national', chapterIds: [], visibility: 'all_members' },
        }),
      ),
    );
    await idempotent(() => national.posts.publish(nationalPost.id));
    expect((await member.posts.get(nationalPost.id)).audience.scope).toBe('national');

    const multi = await idempotent(() =>
      national.posts.create(
        input(title('Multi'), {
          audience: { scope: 'multi_chapter', chapterIds: [CH1, CH2], visibility: 'all_members' },
        }),
      ),
    );
    await idempotent(() => national.posts.publish(multi.id));
    expect((await member.posts.get(multi.id)).id).toBe(multi.id);
    expect((await other.posts.get(multi.id)).id).toBe(multi.id);

    // A treasurer reads published posts only: a draft of the chapter is not found.
    const officer = await signIn('u-officer');
    const draft = await idempotent(() => officer.posts.create(input(title('Hidden draft'))));
    await expect(treasurer.posts.get(draft.id)).rejects.toBeInstanceOf(NotFoundError);
    expect((await treasurer.posts.listManaged()).map((p) => p.id)).not.toContain(draft.id);
  });

  it('a photo is signed for a reader of the audience and gives no URL, and no error, to another chapter', async () => {
    const chairman = await signIn('u-advisor');
    const member = await signIn('u-member');
    const outsider = await signIn('x-ch2-chairman');
    const created = await idempotent(() =>
      chairman.posts.create(input(title('Photo'), { photos: [photo(newRequestId())] })),
    );
    await idempotent(() => chairman.posts.publish(created.id));
    const path = created.photos[0]?.storagePath ?? '';
    expect(path).not.toBe('');

    const readerDeps = signers.get('u-member');
    const outsiderDeps = signers.get('x-ch2-chairman');
    if (!readerDeps || !outsiderDeps) throw new Error('missing deps');
    const viaMember = await readerDeps.signer.signMany('post-photos', [path]);
    expect(viaMember.get(path)).toMatch(/^https?:\/\//);
    const viaOutsider = await outsiderDeps.signer.signMany('post-photos', [path]);
    expect(viaOutsider.get(path)).toBeNull();
    await expect(outsider.posts.get(created.id)).rejects.toBeInstanceOf(NotFoundError);
    expect((await member.posts.get(created.id)).photos[0]?.src).toMatch(/^https?:\/\//);
  });
});

describe('posts public sign-off and refusals', () => {
  it('a minor author cannot sign off; an adult approver can', async () => {
    const minor = await signIn('u-s03');
    const publisher = await signIn('u-s01');
    const chairman = await signIn('u-advisor');
    const draft = await idempotent(() =>
      minor.posts.create(input(title('Public'), { publicMirror: true })),
    );
    const published = await idempotent(() => publisher.posts.publish(draft.id));
    expect(published.publicState).toBe('awaiting_adult');
    await expect(idempotent(() => minor.posts.approvePublic(draft.id))).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    const approved = await idempotent(() => chairman.posts.approvePublic(draft.id));
    expect(approved.publicState).toBe('approved');
    expect(approved.publicApprover?.id).toBeTruthy();
  });

  it('markRead on a draft has no effect; a plain member writes a draft for the own chapter only (M2i.6)', async () => {
    const officer = await signIn('u-officer');
    const draft = await idempotent(() => officer.posts.create(input(title('Own draft'))));
    await expect(officer.posts.markRead(draft.id)).resolves.toBeUndefined();
    expect((await officer.posts.get(draft.id)).isRead).toBe(false);
    const member = await signIn('u-member');
    const own = await idempotent(() => member.posts.create(input(title('Member draft'))));
    expect(own.status).toBe('draft');
    await expect(
      idempotent(() =>
        member.posts.create(
          input(title('Nope'), {
            audience: { scope: 'national', chapterIds: [], visibility: 'all_members' },
          }),
        ),
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});
