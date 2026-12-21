import { chapterDetailSchema, chapterListSchema } from '@db/contracts/foundation';

import { NotImplementedError } from '@/data/errors';
import type { ChapterRepository } from '@/data/repositories';
import type { Chapter, ChapterDetail } from '@/domain';

import { isUuid } from '../dto';
import { NotFoundError } from '@/data/errors';
import { callRpc, type SupabaseDeps } from '../rpc';

/** A chapter picture is shown only when it is an absolute URL; there is no chapter bucket. */
function chapterImage(value: string | null): string | null {
  return value !== null && /^https?:\/\//i.test(value) ? value : null;
}

/**
 * `meeting` is null for callers without `chapter.read` (the type becomes nullable in M4a.4, row
 * C3); until then the DTO is passed through unchanged.
 */
function toChapter<T extends { imageUrl: string | null }>(dto: T): T {
  return { ...dto, imageUrl: chapterImage(dto.imageUrl) };
}

/**
 * Supabase implementation of `ChapterRepository`. M4a.3 wrote `list` and `get` (the shell reads
 * chapter names on every page); the other methods are M4a.4's.
 */
export function createSupabaseChapterRepository(deps: SupabaseDeps): ChapterRepository {
  return {
    async list() {
      const rows = await callRpc(deps, 'chapter_list', {}, { contract: chapterListSchema });
      return rows.map((row) => toChapter(row)) as unknown as Chapter[];
    },

    async get(chapterId) {
      if (!isUuid(chapterId)) throw new NotFoundError('chapter', chapterId);
      const row = await callRpc(
        deps,
        'chapter_get',
        { p_chapter_id: chapterId },
        { entity: { type: 'chapter', id: chapterId }, contract: chapterDetailSchema },
      );
      return toChapter(row) as unknown as ChapterDetail;
    },

    summaries: () => Promise.reject(new NotImplementedError('chapters.summaries')),
    create: () => Promise.reject(new NotImplementedError('chapters.create')),
    update: () => Promise.reject(new NotImplementedError('chapters.update')),
  };
}
