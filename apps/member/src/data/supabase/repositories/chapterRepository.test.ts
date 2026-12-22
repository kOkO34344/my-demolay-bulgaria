import { afterEach, describe, expect, it, vi } from 'vitest';

import { ConflictError, ForbiddenError, NotFoundError } from '@/data/errors';
import type { ChapterInput } from '@/domain';
import { idempotent } from '@/data/requestId';

import { createFakeSupabase, fail } from '../testing/fakeClient';
import { CHAPTER_ID, chapterDetailFixture, chapterFixture, uuid } from '../testing/fixtures';
import { createSupabaseChapterRepository } from './chapterRepository';

afterEach(() => vi.restoreAllMocks());

const text = (en: string, bg: string = en) => ({ en, bg });
const summary = (id: string, en: string, overrides: Record<string, unknown> = {}) => ({
  chapterId: id,
  name: text(en),
  status: 'active',
  memberCount: 10,
  activeMemberCount: 8,
  leaderCount: 2,
  upcomingEventCount: 1,
  publishedAnnouncementCount30d: 3,
  pendingApprovalCount: 4,
  lastActivityAt: '2026-12-01T10:00:00.000Z',
  ...overrides,
});

const INPUT: ChapterInput = {
  slug: 'new-chapter',
  name: text('New', 'Нова'),
  city: text('Varna', 'Варна'),
  description: text('', ''),
  foundedAt: null,
  meeting: {
    schedule: text('Fridays', 'Петъци'),
    venue: text('Hall', 'Зала'),
    address: text('', ''),
    notes: null,
  },
  status: 'active',
  imageUrl: null,
};

describe('chapters.get', () => {
  it('drops canContact from the leaders and signs their avatars, with a null fallback', async () => {
    const good = `${uuid(2)}/avatar/a.jpg`;
    const leader = (id: string, avatarUrl: string | null) => ({
      id,
      displayName: text('Leader'),
      avatarUrl,
      chapterId: CHAPTER_ID,
      position: null,
      positionIsDemoData: false,
      isLeader: true,
      canContact: false,
    });
    const fake = createFakeSupabase({
      rpc: {
        chapter_get: chapterDetailFixture({
          leaders: [leader(uuid(2), good), leader(uuid(3), `${uuid(3)}/avatar/b.jpg`)],
        }),
      },
      storage: { signedUrl: (_b, path) => (path === good ? `https://fake.test/${path}` : null) },
    });
    const chapter = await createSupabaseChapterRepository(fake.deps).get(CHAPTER_ID);
    expect(chapter.leaders.map((l) => l.avatarUrl)).toEqual([`https://fake.test/${good}`, null]);
    expect(chapter.leaders[0]).not.toHaveProperty('canContact');
    expect(chapter.memberCount).toBe(12);
  });

  it('keeps a null meeting', async () => {
    const fake = createFakeSupabase({
      rpc: { chapter_get: chapterDetailFixture({ meeting: null }) },
    });
    expect((await createSupabaseChapterRepository(fake.deps).get(CHAPTER_ID)).meeting).toBeNull();
  });
});

describe('chapters.summaries', () => {
  it('unwraps {items,total} and sorts by English name, then id', async () => {
    const fake = createFakeSupabase({
      rpc: {
        chapter_summaries: {
          items: [summary(uuid(3), 'Beta'), summary(uuid(2), 'Beta'), summary(uuid(4), 'Alpha')],
          total: 3,
        },
      },
    });
    const items = await createSupabaseChapterRepository(fake.deps).summaries();
    expect(items.map((s) => s.chapterId)).toEqual([uuid(4), uuid(2), uuid(3)]);
    expect(fake.rpcCalls('chapter_summaries')[0]?.args).toEqual({});
  });

  it('passes PT403 through as a ForbiddenError', async () => {
    const fake = createFakeSupabase({
      rpc: {
        chapter_summaries: () =>
          fail({
            code: 'PT403',
            message: 'integration.errors.forbidden',
            details: null,
            hint: 'permission_denied',
          }),
      },
    });
    await expect(createSupabaseChapterRepository(fake.deps).summaries()).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });
});

describe('chapters.create and update', () => {
  it('create sends the whole record with the request id last and no image', async () => {
    const fake = createFakeSupabase({ rpc: { create_chapter: chapterFixture() } });
    await idempotent(() =>
      createSupabaseChapterRepository(fake.deps).create({
        ...INPUT,
        imageUrl: 'data:image/png;base64,AAAA',
      }),
    );
    const args = fake.rpcCalls('create_chapter')[0]?.args ?? {};
    expect(Object.keys(args)).toEqual(['p_input', 'p_request_id']);
    expect(args.p_input).toEqual({ ...INPUT, imageUrl: null });
    expect(typeof args.p_request_id).toBe('string');
  });

  it('update sends p_chapter_id, p_input and the request id last', async () => {
    const fake = createFakeSupabase({ rpc: { update_chapter: chapterFixture() } });
    const chapter = await idempotent(() =>
      createSupabaseChapterRepository(fake.deps).update(CHAPTER_ID, INPUT),
    );
    const args = fake.rpcCalls('update_chapter')[0]?.args ?? {};
    expect(Object.keys(args)).toEqual(['p_chapter_id', 'p_input', 'p_request_id']);
    expect(chapter.id).toBe(CHAPTER_ID);
  });

  it('maps a taken slug to the slugTaken conflict, and a malformed id to NotFoundError', async () => {
    const fake = createFakeSupabase({
      rpc: {
        update_chapter: () =>
          fail({ code: 'PT409', message: 'dbCore.errors.slugTaken', details: null, hint: null }),
      },
    });
    const repo = createSupabaseChapterRepository(fake.deps);
    const error = await repo.update(CHAPTER_ID, INPUT).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictError);
    expect(error).toMatchObject({ messageKey: 'dbCore.errors.slugTaken' });
    await expect(repo.update('ch-1', INPUT)).rejects.toBeInstanceOf(NotFoundError);
  });
});
